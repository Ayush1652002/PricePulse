import * as cheerio from "cheerio";
import { rewriteFlipkartDlUrl } from "./url.helper.js";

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

  // 2. Strict JSON-LD — typed Product/Offer objects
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

  // 3. Flipkart & Universal Selectors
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

  // 4. Flipkart mweb "Buy at ₹XXX" or standalone rupee price node fallback
  const bodyText = $clean("body").text();
  const buyAtMatch = bodyText.match(/Buy at\s*₹\s*([0-9,]+(?:\.\d{1,2})?)/i);
  if (buyAtMatch?.[1]) {
    const val = Number(buyAtMatch[1].replace(/,/g, ""));
    if (val >= 1 && val < 10_000_000) return val;
  }

  return null;
}

export function parseTitle($: cheerio.CheerioAPI): string | null {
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
    return metaTitle.trim();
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