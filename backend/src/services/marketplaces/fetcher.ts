import {
  parseFlipkartPrice,
  extractFlipkartProductUrlFromHtml,
  isFlipkartBlockedHtml,
  isFlipkartProductUrl,
} from "./flipkart.parser.js";
import {
  extractFirstUrl,
  isFlipkartShortUrl,
  isShortUrl,
  isAllowedRedirectTarget,
  rewriteFlipkartDlUrl,
  cleanFlipkartUrl,
} from "./url.helper.js";

// Every network call below stops after a few seconds, so one slow website cannot block a worker.
const SHORT_URL_TIMEOUT_MS = 8_000;
const DIRECT_FETCH_TIMEOUT_MS = 10_000;
const PROXY_FETCH_TIMEOUT_MS = 15_000;
const SCRAPER_API_TIMEOUT_MS = 25_000;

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

  const rewrittenFlipkart = rewriteFlipkartDlUrl(cleanInput);
  if (rewrittenFlipkart !== cleanInput) {
    return rewrittenFlipkart;
  }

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
        "User-Agent": BROWSER_USER_AGENT,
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

export async function fetchHtml(url: string) {
  const resolvedUrl = isShortUrl(url) ? await resolveShortUrl(url) : extractFirstUrl(url);

  // 1. Try Direct Fetch with realistic Browser Headers first
  try {
    const directRes = await fetch(resolvedUrl, {
      method: "GET",
      headers: {
        "User-Agent": BROWSER_USER_AGENT,
        Accept:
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