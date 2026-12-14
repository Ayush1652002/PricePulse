import * as cheerio from "cheerio";
import {
  parseFlipkartPrice,
  extractFlipkartProductUrlFromHtml,
  isFlipkartBlockedHtml,
  isFlipkartProductUrl,
} from "./flipkart.parser.js";

export function extractFirstUrl(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/https?:\/\/[^\s<>"'\])]+/i);
  if (match) {
    return match[0].replace(/[.,;!?)]+$/, "");
  }
  return trimmed;
}

export function isAmazonShortUrl(url: string): boolean {
  return /^https?:\/\/(www\.)?amzn\.(in|to|com|eu)\/d\//i.test(url);
}

export function isFlipkartShortUrl(url: string): boolean {
  return /^https?:\/\/(www\.)?(dl\.flipkart\.com|fkrt\.it)\//i.test(url);
}

export function isShortUrl(url: string): boolean {
  return /^https?:\/\/(www\.)?(amzn\.(in|to|com|eu)|dl\.flipkart\.com|fkrt\.it)\//i.test(url);
}

// Every network call below stops after a few seconds, so one slow website cannot block a worker.
const SHORT_URL_TIMEOUT_MS = 8_000;
const DIRECT_FETCH_TIMEOUT_MS = 10_000;
const PROXY_FETCH_TIMEOUT_MS = 15_000;
const SCRAPER_API_TIMEOUT_MS = 25_000;

// A short link may only end up on one of the shops we support.
const ALLOWED_REDIRECT_HOST = /(^|\.)(amazon\.[a-z.]+|flipkart\.com|croma\.com|ebay\.[a-z.]+)$/i;

function isAllowedRedirectTarget(url: string): boolean {
  try {
    return ALLOWED_REDIRECT_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function rewriteFlipkartDlUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname.toLowerCase() === "dl.flipkart.com" &&
      parsed.pathname.startsWith("/dl/")
    ) {
      const cleanPath = parsed.pathname.replace(/^\/dl\//, "/");
      const rewritten = new URL(`https://www.flipkart.com${cleanPath}`);
      rewritten.search = parsed.search;
      return rewritten.toString();
    }
  } catch {}
  return url;
}

export function extractFlipkartFallbackFromUrl(url: string): {
  title: string | null;
  price: number | null;
} {
  let title: string | null = null;
  let price: number | null = null;

  try {
    const parsed = new URL(rewriteFlipkartDlUrl(url));

    // Extract human-readable product title from /<slug>/p/itm...
    const slugMatch = parsed.pathname.match(/^\/([^/]+)\/p\/itm/i);
    if (slugMatch?.[1]) {
      const words = slugMatch[1]
        .split("-")
        .filter(Boolean)
        .map((w) => {
          if (/^(5g|4g|gb|tb|ram|rom|led|oled|amoled|uhd|fhd|hd|pro|max|plus|ultra|mini|se|fe)$/i.test(w)) {
            return w.toUpperCase();
          }
          return w.charAt(0).toUpperCase() + w.slice(1);
        });
      if (words.length >= 2) {
        title = words.join(" ");
      }
    }

    // Extract displayPrice from base64-encoded ctx query param when present in Flipkart share links
    const ctxParam = parsed.searchParams.get("ctx");
    if (ctxParam) {
      const decoded = Buffer.from(ctxParam, "base64").toString("utf8");
      const ctxObj = JSON.parse(decoded);
      const rawDisplayPrice = ctxObj?.displayPrice ?? ctxObj?.price;
      if (rawDisplayPrice !== undefined && rawDisplayPrice !== null) {
        const numeric = Number(String(rawDisplayPrice).replace(/[^0-9.]/g, ""));
        if (Number.isFinite(numeric) && numeric >= 1 && numeric < 10_000_000) {
          price = numeric;
        }
      }
    }
  } catch {}

  return { title, price };
}

const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const FLIPKART_REDIRECT_HOP_TIMEOUT_MS = 5_000;
const FLIPKART_MAX_REDIRECT_HOPS = 5;
const SCRAPER_API_ATTEMPTS = 2;

function getScraperApiKey(): string | undefined {
  return process.env.SCRAPER_API_KEY?.trim() || undefined;
}

function isUsableFlipkartHtml(html: string | null | undefined): html is string {
  if (!html || html.length <= 1000) {
    if (html !== undefined && html !== null) console.warn(`[Flipkart] page too short (${html.length} chars)`);
    return false;
  }
  // A page we can read a price from is a product page, whatever else its scripts mention.
  if (parseFlipkartPrice(html) !== null) return true;
  const blocked = isFlipkartBlockedHtml(html);
  if (blocked) {
    console.warn("[Flipkart] page rejected as blocked", {
      length: html.length,
      title: html.match(/<title[^>]*>([^<]*)/i)?.[1]?.slice(0, 120),
    });
  }
  return !blocked;
}

/**
 * Fetches a page through ScraperAPI WITHOUT country_code (the free plan rejects it) and without
 * render=true. Retries once on timeouts, 429 and 5xx. The API key is never logged.
 */
async function fetchViaScraperApi(targetUrl: string, apiKey: string): Promise<string | null> {
  for (let attempt = 1; attempt <= SCRAPER_API_ATTEMPTS; attempt++) {
    try {
      const apiUrl = new URL("https://api.scraperapi.com/");
      apiUrl.searchParams.set("api_key", apiKey);
      apiUrl.searchParams.set("url", targetUrl);

      const res = await fetch(apiUrl.toString(), {
        signal: AbortSignal.timeout(SCRAPER_API_TIMEOUT_MS),
      });

      if (res.ok) return await res.text();

      console.warn(`[Flipkart] ScraperAPI responded ${res.status} (attempt ${attempt}) for ${targetUrl}`);
      const retryable = res.status === 429 || res.status === 408 || res.status >= 500;
      if (!retryable) return null;
    } catch (error) {
      console.warn(
        `[Flipkart] ScraperAPI request failed (attempt ${attempt}) for ${targetUrl}:`,
        error instanceof Error ? error.message : error
      );
    }
    if (attempt < SCRAPER_API_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  return null;
}

/**
 * Resolves a Flipkart short link (dl.flipkart.com/s/..., fkrt.it/...) to the long product URL.
 *
 * Render's US IP is often answered with HTTP 429 by Akamai, so:
 *   1. follow the redirect chain by hand (cheap, and works whenever Akamai lets the request through)
 *   2. otherwise fetch the short link through ScraperAPI and read the canonical product URL out of
 *      the page it returns. That page IS the product page, so it is handed back to the caller and
 *      the product does not have to be fetched (and paid for) a second time.
 * `url` is returned unchanged when the link cannot be resolved.
 */
async function resolveFlipkartShortUrl(shortUrl: string): Promise<{ url: string; html?: string }> {
  let current = shortUrl;

  for (let hop = 0; hop < FLIPKART_MAX_REDIRECT_HOPS; hop++) {
    let response: Response;
    try {
      response = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(FLIPKART_REDIRECT_HOP_TIMEOUT_MS),
        headers: { "User-Agent": BROWSER_USER_AGENT, "Accept-Language": "en-IN,en;q=0.9" },
      });
    } catch {
      break;
    }

    const location = response.headers?.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      let next: string;
      try {
        next = rewriteFlipkartDlUrl(new URL(location, current).toString());
      } catch {
        break;
      }
      // Never keep walking into a site we do not support.
      if (!isAllowedRedirectTarget(next)) break;
      if (isFlipkartProductUrl(next)) return { url: next };
      current = next;
      continue;
    }
    break;
  }

  const apiKey = getScraperApiKey();
  if (apiKey) {
    const html = await fetchViaScraperApi(shortUrl, apiKey);
    if (isUsableFlipkartHtml(html)) {
      const canonical = extractFlipkartProductUrlFromHtml(html);
      return canonical ? { url: canonical, html } : { url: shortUrl, html };
    }
  }

  return { url: shortUrl };
}

export async function resolveShortUrl(url: string): Promise<string> {
  const cleanInput = extractFirstUrl(url);

  // Deterministically rewrite dl.flipkart.com/dl/<slug>/p/<itm> without risking US-IP geo/bot redirect blocks
  const rewrittenFlipkart = rewriteFlipkartDlUrl(cleanInput);
  if (rewrittenFlipkart !== cleanInput) {
    return rewrittenFlipkart;
  }

  // dl.flipkart.com/s/... and fkrt.it/... need the block-aware resolver above.
  if (isFlipkartShortUrl(cleanInput)) {
    return (await resolveFlipkartShortUrl(cleanInput)).url;
  }

  let finalUrl = cleanInput;

  try {
    const response = await fetch(cleanInput, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(SHORT_URL_TIMEOUT_MS),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
      },
    });
    finalUrl = response.url || cleanInput;
  } catch {
    return cleanInput;
  }

  if (!isAllowedRedirectTarget(finalUrl)) {
    throw new Error("Short link redirected to an unsupported website.");
  }

  return rewriteFlipkartDlUrl(finalUrl);
}

/**
 * Fetches a Flipkart product page for ANY supported Flipkart link (long, /dl/, /s/ or fkrt.it).
 * With SCRAPER_API_KEY set, ScraperAPI is used first because Flipkart answers Render's IP with a
 * 429 (a direct attempt would only add latency); without a key a direct request is the only option.
 * Returns the HTML plus the best known long product URL (used for the externalId).
 */
export async function fetchFlipkartPage(inputUrl: string): Promise<{ html: string; finalUrl: string }> {
  let url = rewriteFlipkartDlUrl(extractFirstUrl(inputUrl));
  let prefetchedHtml: string | undefined;

  if (isFlipkartShortUrl(url)) {
    const resolved = await resolveFlipkartShortUrl(url);
    url = resolved.url;
    prefetchedHtml = resolved.html;
  }

  const isStillShort = isFlipkartShortUrl(url);
  const finalUrl = isStillShort ? url : cleanFlipkartUrl(url);

  if (isUsableFlipkartHtml(prefetchedHtml)) {
    return { html: prefetchedHtml, finalUrl };
  }

  if (isStillShort) {
    throw new Error("Could not resolve the Flipkart short link.");
  }

  const apiKey = getScraperApiKey();
  if (apiKey) {
    const html = await fetchViaScraperApi(finalUrl, apiKey);
    if (isUsableFlipkartHtml(html)) return { html, finalUrl };
  }

  try {
    const res = await fetch(finalUrl, {
      method: "GET",
      headers: {
        "User-Agent": BROWSER_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-IN,en-US;q=0.9,en;q=0.8",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(DIRECT_FETCH_TIMEOUT_MS),
    });
    if (res.ok) {
      const html = await res.text();
      if (isUsableFlipkartHtml(html)) return { html, finalUrl };
    }
  } catch {
    // fall through to the error below
  }

  throw new Error("Unable to fetch Flipkart product page.");
}

export function isBlockedOrHomepageHtml(html: string): boolean {
  const lower = html.toLowerCase();
  if (lower.includes("validatecaptcha")) return true;
  if (lower.includes("online shopping india | buy mobiles")) return true;
  if (lower.includes("online shopping site for mobiles, electronics, furniture")) return true;
  if (lower.includes("wow, looks like all of india is here")) return true;
  if (lower.includes("hang in there, the offers are worth the wait")) return true;
  if (lower.includes("are you a human") || lower.includes("captcha-delivery")) return true;
  return false;
}

export function getExternalId(url: string, marketplace: string) {
  const parsed = new URL(url);

  if (marketplace === "Amazon") {
    const match = parsed.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    if (match) return match[1];
  }

  if (marketplace === "Flipkart") {
    const pid = parsed.searchParams.get("pid");
    if (pid) return pid;
    const match = parsed.pathname.match(/\/p\/(itm[a-zA-Z0-9]+)/i);
    if (match) return match[1];
  }

  if (marketplace === "eBay") {
    const match = parsed.pathname.match(/\/(?:itm|p)\/(\d+)/i);
    if (match) return match[1];
  }

  return `url-${Buffer.from(parsed.toString()).toString("base64url").slice(0, 40)}`;
}

export function cleanAmazonUrl(url: string) {
  const parsed = new URL(url);
  const match = parsed.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
  return match ? `${parsed.origin}/dp/${match[1]}` : url;
}

export function cleanFlipkartUrl(url: string) {
  const normalized = rewriteFlipkartDlUrl(url);
  const parsed = new URL(normalized);
  const pid = parsed.searchParams.get("pid");
  const clean = new URL(`${parsed.origin}${parsed.pathname}`);
  if (pid) {
    clean.searchParams.set("pid", pid);
  }
  return clean.toString();
}

export function parsePrice($: cheerio.CheerioAPI): number | null {
  const $clean = cheerio.load($.html());
  $clean(".a-text-price, .a-text-strike, .basisPrice, del, s, .strike-price, .strikethrough, [data-a-color='secondary']").remove();

  // 1. Amazon Target Selling Price Containers (HIGHEST PRIORITY)
  const amazonContainers = [
    ".priceToPay",
    ".apex_pricetopay_value",
    ".reinventPricePriceToPayMargin",
    "#corePriceDisplay_desktop_feature_div",
    "#corePrice_feature_div",
    "#priceblock_dealprice",
    "#priceblock_ourprice",
    "#price",
  ];

  for (const selector of amazonContainers) {
    const container = $clean(selector).first();
    if (!container.length) continue;

    const wholeText = container.find(".a-price-whole").first().text().trim();
    if (wholeText) {
      const match = wholeText.replace(/,/g, "").match(/(\d+)/);
      if (match) {
        const val = Number(match[1]);
        if (val >= 10 && val < 10_000_000) return val;
      }
    }

    const offText = container.find(".a-offscreen").first().text().trim();
    if (offText) {
      const match = offText.replace(/,/g, "").match(/(\d+(?:\.\d{1,2})?)/);
      if (match) {
        const val = Number(match[1]);
        if (val >= 10 && val < 10_000_000) return val;
      }
    }
  }

  // 2. eBay Specific Price Selectors
  const ebaySelectors = [
    "[data-testid='x-price-primary'] .ux-textspans",
    "[data-testid='x-price-primary']",
    ".x-price-primary .ux-textspans",
    ".x-price-primary",
    "#prcIsum",
    "#mm-saleDscrPrc",
    ".x-bin-price__content",
  ];

  for (const selector of ebaySelectors) {
    const element = $clean(selector).first();
    if (!element.length) continue;

    const text = element.attr("content") ?? element.attr("value") ?? element.text();
    const match = text.replace(/,/g, "").match(/(\d+(?:\.\d{1,2})?)/);

    if (match) {
      const val = Number(match[1]);
      if (val >= 1 && val < 10_000_000) return val;
    }
  }

  // 3. Strict JSON-LD — typed Product/Offer objects
  const jsonLdScripts = $clean('script[type="application/ld+json"]');
  for (let i = 0; i < jsonLdScripts.length; i++) {
    try {
      const content = $clean(jsonLdScripts[i]).html();
      if (!content) continue;

      const data = JSON.parse(content);
      const items = Array.isArray(data) ? data : [data];

      for (const item of items) {
        const type = item?.["@type"];
        if (type !== "Product" && type !== "Offer" && type !== "AggregateOffer") continue;

        const offers = item?.offers;
        const offerList = Array.isArray(offers) ? offers : offers ? [offers] : [];
        for (const offer of offerList) {
          const rawPrice = offer?.price ?? offer?.lowPrice;
          if (rawPrice !== undefined && rawPrice !== null) {
            const val = Number(String(rawPrice).replace(/[^0-9.]/g, ""));
            if (val >= 1) return val;
          }
        }

        if (item?.price !== undefined) {
          const val = Number(String(item.price).replace(/[^0-9.]/g, ""));
          if (val >= 1) return val;
        }
      }
    } catch {}
  }
// 4. Flipkart & Croma Selectors
  const otherSelectors = [
    // Flipkart (Desktop + React Native Web atomic classes)
    ".Nx9bqj._4b5DiR",
    ".Nx9bqj",
    "._30jeq3._16JgWd",
    "._30jeq3",
    ".hZ3P6w",
    "._1psv1zeko",
    "._1psv1zekc",
    "[class*='_1psv1zekc']",

    // Croma
    ".cp-price",
    "#pdp-price",
    ".pdp-price",
    "[class*='pdp-price']",
    ".pdp-price .amount",
    ".new-price .amount",
    ".main-price",
    ".amount",

    // Universal fallbacks
    '[itemprop="price"]',
    'meta[property="product:price:amount"]',
    'meta[property="og:price:amount"]',
    'meta[name="twitter:data1"]',
    ".a-price-whole",
    ".a-price .a-offscreen",
  ];

  for (const selector of otherSelectors) {
    const elements = $clean(selector).toArray();
    for (const el of elements) {
      const text = $clean(el).attr("content") ?? $clean(el).attr("value") ?? $clean(el).text();
      const match = text.replace(/,/g, "").match(/(\$|₹|£|EUR)?\s*(\d+(?:\.\d{1,2})?)/);

      if (match && match[2]) {
        const val = Number(match[2]);
        if (val >= 1 && val < 10_000_000) return val;
      }
    }
  }

  // 5. Flipkart mweb "Buy at ₹XXX" or standalone rupee price node fallback
  const bodyText = $clean("body").text();
  const buyAtMatch = bodyText.match(/Buy at\s*₹\s*([0-9,]+(?:\.\d{1,2})?)/i);
  if (buyAtMatch?.[1]) {
    const val = Number(buyAtMatch[1].replace(/,/g, ""));
    if (val >= 1 && val < 10_000_000) return val;
  }

  return null;
}

export function parseTitle($: cheerio.CheerioAPI): string | null {
  const ebayTitle = $("[data-testid='x-item-title'] .ux-textspans, .x-item-title").first().text().trim();
  if (ebayTitle) return ebayTitle;

  const metaTitle =
    $('meta[property="og:title"]').attr("content") ||
    $('meta[name="title"]').attr("content") ||
    $("title").text().trim() ||
    $("#productTitle").text().trim() ||
    $("h1").first().text().trim();

  if (
    metaTitle &&
    !metaTitle.toLowerCase().includes("access denied") &&
    !metaTitle.toLowerCase().includes("error page") &&
    !metaTitle.toLowerCase().includes("online shopping india | buy mobiles")
  ) {
    return metaTitle.replace(/\s*\|?\s*eBay$/i, "").trim();
  }

  const jsonLdScripts = $('script[type="application/ld+json"]');
  for (let i = 0; i < jsonLdScripts.length; i++) {
    try {
      const content = $(jsonLdScripts[i]).html();
      if (!content) continue;
      const data = JSON.parse(content);
      const item = Array.isArray(data) ? data[0] : data;
      if (item?.["@type"] === "Product" && item?.name) return item.name;
    } catch {}
  }

  return null;
}

export async function fetchHtml(url: string) {
  const resolvedUrl = isShortUrl(url) ? await resolveShortUrl(url) : extractFirstUrl(url);

  // 1. Try Direct Fetch with realistic Browser Headers first
  try {
    const directRes = await fetch(resolvedUrl, {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
        "Accept":
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-IN,en-US;q=0.9,en;q=0.8",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(DIRECT_FETCH_TIMEOUT_MS),
    });

    if (directRes.ok) {
      const html = await directRes.text();
      if (html && html.length > 1000 && !isBlockedOrHomepageHtml(html)) {
        return html;
      }
    }
  } catch {}
// 2. Proxy Fallback (ScraperAPI) when SCRAPER_API_KEY is set on Render
  const scraperApiKey = process.env.SCRAPER_API_KEY?.trim();
  if (scraperApiKey) {
    try {
      const apiUrl = new URL("https://api.scraperapi.com/");
      apiUrl.searchParams.set("api_key", scraperApiKey);
      apiUrl.searchParams.set("url", resolvedUrl);

      const scraperRes = await fetch(apiUrl.toString(), {
        signal: AbortSignal.timeout(SCRAPER_API_TIMEOUT_MS),
      });

      if (scraperRes.ok) {
        const html = await scraperRes.text();
        if (html && html.length > 1000 && !isBlockedOrHomepageHtml(html)) {
          return html;
        }
      }
    } catch {}
  }

  // 3. Jina AI Fallback
  try {
    const response = await fetch(`https://r.jina.ai/${resolvedUrl}`, {
      headers: {
        "X-Return-Format": "html",
        "Accept-Language": "en-IN,en;q=0.9",
      },
      signal: AbortSignal.timeout(PROXY_FETCH_TIMEOUT_MS),
    });

    if (response.ok) {
      const html = await response.text();
      if (html && html.length > 500 && !isBlockedOrHomepageHtml(html)) {
        return html;
      }
    }
  } catch {}

  // 4. Universal Proxy Fallback (CorsProxy)
  try {
    const corsRes = await fetch(`https://corsproxy.io/?${encodeURIComponent(resolvedUrl)}`, {
      signal: AbortSignal.timeout(PROXY_FETCH_TIMEOUT_MS),
    });
    if (corsRes.ok) {
      const html = await corsRes.text();
      if (html && html.length > 1000 && !isBlockedOrHomepageHtml(html)) {
        return html;
      }
    }
  } catch {}

  throw new Error("Unable to fetch product page from marketplace.");
}