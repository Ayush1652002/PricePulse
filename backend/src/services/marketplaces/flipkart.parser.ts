import * as cheerio from "cheerio";

/**
 * Flipkart-only HTML parsing.
 *
 * Flipkart serves several very different pages depending on who asks:
 *   - desktop pages        -> `.Nx9bqj`, `._30jeq3` price classes, JSON-LD
 *   - mweb / React Native Web pages (what ScraperAPI returns without render=true)
 *                          -> atomic CSS classes such as `_1psv1zekc` / `_1psv1zeko`
 *                             and a "Buy at ₹309" call-to-action
 *   - pages with an embedded JSON state blob
 *
 * The page always contains more than one rupee amount: the selling price, the struck-through
 * MRP, EMI snippets ("₹17/month"), exchange offers, other products... The functions below only
 * ever return the SELLING price, and return null rather than guess when they are not sure.
 */

// A cheerio selection of one element (domhandler's node types are not re-exported by cheerio).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sel = cheerio.Cheerio<any>;

const MIN_PRICE = 1;
const MAX_PRICE = 10_000_000;

// A node whose whole text is just an amount: "₹309", "₹1,29,999", "Rs. 499", "309".
const PRICE_ONLY = /^(?:₹|Rs\.?|INR)?\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)$/i;

// Class fragments of Flipkart's atomic CSS (React Native Web / mweb). Used only for the
// last-resort node heuristic; the "Buy at ₹N" rule does not depend on them.
const ATOMIC_CLASS_HINT = /_1psv1ze|v1zwn2/;

function toValidPrice(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const value = typeof raw === "number" ? raw : Number(String(raw).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(value) || value < MIN_PRICE || value >= MAX_PRICE) return null;
  return value;
}

function normalizeText(text: string): string {
  return text.replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Returns the number if `text` is nothing but a rupee amount, otherwise null. */
function parseExactPrice(text: string): number | null {
  const match = normalizeText(text).match(PRICE_ONLY);
  return match?.[1] ? toValidPrice(match[1]) : null;
}

// ---------------------------------------------------------------------------------------------
// Blocked page detection (Flipkart specific, deliberately narrower than the shared helper)
// ---------------------------------------------------------------------------------------------

/**
 * True when the HTML is an Akamai block / captcha / generic homepage instead of a product page.
 * The generic homepage markers only count when the page has no sign of a product, so a real
 * product page that merely mentions them in a meta description is not thrown away.
 */
export function isFlipkartBlockedHtml(html: string): boolean {
  // Scripts/styles are ignored: a real product page's JS bundle can mention "validatecaptcha" etc.
  const lower = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .toLowerCase();

  if (lower.includes("wow, looks like all of india is here")) return true;
  if (lower.includes("hang in there, the offers are worth the wait")) return true;
  if (lower.includes("validatecaptcha") || lower.includes("captcha-delivery")) return true;
  if (lower.includes("are you a human")) return true;
  if (lower.length < 6000 && lower.includes("access denied")) return true;

  const looksLikeProduct =
    /\/p\/itm[a-z0-9]+/i.test(html) ||
    /buy at\s*(?:<[^>]*>|\s|<!--.*?-->)*₹/i.test(html) ||
    /"@type"\s*:\s*"Product"/i.test(html);

  if (!looksLikeProduct) {
    if (lower.includes("online shopping india | buy mobiles")) return true;
    if (lower.includes("online shopping site for mobiles, electronics, furniture")) return true;
  }

  return false;
}

// ---------------------------------------------------------------------------------------------
// Struck-through (MRP) and EMI detection
// ---------------------------------------------------------------------------------------------

/** Class names that a <style> block in the page declares as `line-through`. */
function collectStruckClasses($: cheerio.CheerioAPI): Set<string> {
  const struck = new Set<string>();
  $("style").each((_, node) => {
    const css = $(node).html() ?? "";
    const rule = /\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)\s*\{[^}]*line-through[^}]*\}/g;
    let match: RegExpExecArray | null;
    while ((match = rule.exec(css)) !== null) {
      if (match[1]) struck.add(match[1]);
    }
  });
  return struck;
}

function isStruckThrough($: cheerio.CheerioAPI, $node: Sel, struckClasses: Set<string>): boolean {
  if ($node.closest("del, s, strike").length > 0) return true;
  if ($node.closest("[style*='line-through']").length > 0) return true;

  const chain = $node.add($node.parents()).toArray();
  for (const el of chain) {
    const classAttr = $(el).attr("class");
    if (!classAttr) continue;
    for (const cls of classAttr.split(/\s+/)) {
      if (!cls) continue;
      if (struckClasses.has(cls)) return true;
      if (/(^|[-_])(strike|strikethrough|line-?through)([-_]|$)/i.test(cls)) return true;
    }
  }
  return false;
}

/** "₹17/month", "₹17" followed by a "/month" sibling, or "EMI from ₹17". */
function looksLikeEmi($node: Sel, rawText: string): boolean {
  const next = normalizeText($node.next().text()).toLowerCase();
  if (/^(\/|per\s)\s*(month|mo)\b/.test(next)) return true;

  const prev = normalizeText($node.prev().text()).toLowerCase();
  if (/\bemi\b/.test(prev)) return true;

  const parentText = normalizeText($node.parent().text());
  const amount = escapeRegExp(normalizeText(rawText));
  return new RegExp(`${amount}\\s*(?:/|per)\\s*(?:month|mo)\\b`, "i").test(parentText);
}

// ---------------------------------------------------------------------------------------------
// Price strategies (each returns the selling price or null)
// ---------------------------------------------------------------------------------------------

// 1. Desktop pages. These classes only ever wrap the selling price (the MRP uses other classes).
const DESKTOP_PRICE_SELECTORS = [
  ".Nx9bqj._4b5DiR",
  ".Nx9bqj",
  "._30jeq3._16JgWd",
  "._30jeq3",
  ".hZ3P6w",
];

function priceFromDesktopSelectors($: cheerio.CheerioAPI, struck: Set<string>): number | null {
  for (const selector of DESKTOP_PRICE_SELECTORS) {
    for (const node of $(selector).toArray()) {
      const $node = $(node);
      const text = $node.text();
      const value = parseExactPrice(text);
      if (value === null) continue;
      if (isStruckThrough($, $node, struck)) continue;
      if (looksLikeEmi($node, text)) continue;
      return value;
    }
  }
  return null;
}

// 2. Typed JSON-LD (Product / Offer / AggregateOffer), including @graph wrappers.
function priceFromJsonLd($: cheerio.CheerioAPI): number | null {
  const scripts = $('script[type="application/ld+json"]').toArray();

  const visit = (item: unknown): number | null => {
    if (!item || typeof item !== "object") return null;
    const obj = item as Record<string, unknown>;

    if (Array.isArray(obj["@graph"])) {
      for (const child of obj["@graph"] as unknown[]) {
        const found = visit(child);
        if (found !== null) return found;
      }
    }

    const type = obj["@type"];
    const types = Array.isArray(type) ? type : [type];
    if (!types.some((t) => t === "Product" || t === "Offer" || t === "AggregateOffer")) return null;

    const offers = obj["offers"];
    const offerList = Array.isArray(offers) ? offers : offers ? [offers] : [];
    for (const offer of offerList) {
      if (!offer || typeof offer !== "object") continue;
      const o = offer as Record<string, unknown>;
      const value = toValidPrice((o["price"] ?? o["lowPrice"]) as string | number | undefined);
      if (value !== null) return value;
    }

    return toValidPrice(obj["price"] as string | number | undefined);
  };

  for (const script of scripts) {
    try {
      const data = JSON.parse($(script).html() ?? "");
      for (const item of Array.isArray(data) ? data : [data]) {
        const found = visit(item);
        if (found !== null) return found;
      }
    } catch {
      // Malformed JSON-LD is ignored.
    }
  }
  return null;
}

// 3. mweb call-to-action "Buy at ₹309". Explicit, and independent of any CSS class name.
function priceFromBuyAt(html: string): number | null {
  const $text = cheerio.load(html);
  $text("script, style, noscript, template").remove();
  // .text() joins text nodes and ignores the <!-- --> comments React puts between them.
  const text = normalizeText($text("body").text() || $text.root().text());
  const match = text.match(/Buy at\s*₹\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
  return match?.[1] ? toValidPrice(match[1]) : null;
}

// 4. Embedded JSON state. Only keys that mean "price the customer pays" are read;
//    mrp / maximumRetailPrice / emi / exchange keys are never touched.
const NUM = String.raw`\\*"?([0-9]+(?:\.[0-9]+)?)`;
const STATE_PRICE_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\\*"finalPrice\\*"\s*:\s*\{[^{}]*?\\*"value\\*"\s*:\s*` + NUM),
  new RegExp(String.raw`\\*"sellingPrice\\*"\s*:\s*\{[^{}]*?\\*"value\\*"\s*:\s*` + NUM),
  new RegExp(String.raw`\\*"sellingPrice\\*"\s*:\s*` + NUM),
  new RegExp(String.raw`\\*"fsp\\*"\s*:\s*` + NUM),
  new RegExp(String.raw`\\*"specialPrice\\*"\s*:\s*` + NUM),
];

function priceFromEmbeddedState($: cheerio.CheerioAPI): number | null {
  const scripts = $("script")
    .toArray()
    .map((node) => $(node).html() ?? "")
    .filter((text) => text.length > 0);

  for (const pattern of STATE_PRICE_PATTERNS) {
    for (const text of scripts) {
      const match = text.match(pattern);
      const value = match?.[1] ? toValidPrice(match[1]) : null;
      if (value !== null) return value;
    }
  }
  return null;
}

// 5. Last resort for atomic-CSS pages that have no "Buy at" button: leaf nodes that are exactly
//    an amount. Struck-through and EMI nodes are dropped. The selling price and the MRP sit next
//    to each other, and the MRP is never lower than the selling price, so the lowest amount of
//    the first such pair is the selling price. A lone amount is accepted only when it carries a
//    known atomic class, to avoid picking up an unrelated number.
function priceFromAtomicNodes($: cheerio.CheerioAPI, struck: Set<string>): number | null {
  type Group = { parent: unknown; values: number[]; atomic: boolean };
  const groups: Group[] = [];

  $("*").each((_, node) => {
    const $node = $(node);
    if ($node.children().length > 0) return;
    const text = $node.text();
    const value = parseExactPrice(text);
    if (value === null) return;
    if (isStruckThrough($, $node, struck)) return;
    if (looksLikeEmi($node, text)) return;

    const parent = $node.parent().get(0);
    let group = groups.find((g) => g.parent === parent);
    if (!group) {
      group = { parent, values: [], atomic: false };
      groups.push(group);
    }
    group.values.push(value);
    if (ATOMIC_CLASS_HINT.test($node.attr("class") ?? "")) group.atomic = true;
  });

  const pair = groups.find((g) => g.atomic && new Set(g.values).size >= 2);
  if (pair) return Math.min(...pair.values);

  const single = groups.find((g) => g.atomic && g.values.length >= 1);
  return single ? single.values[0] ?? null : null;
}

// 6. Meta tags.
function priceFromMeta($: cheerio.CheerioAPI): number | null {
  for (const selector of ['meta[property="product:price:amount"]', 'meta[property="og:price:amount"]']) {
    const value = toValidPrice($(selector).attr("content"));
    if (value !== null) return value;
  }
  return null;
}

/** Selling price of a Flipkart product page, or null when it cannot be determined safely. */
export function parseFlipkartPrice(html: string): number | null {
  if (!html) return null;
  const $ = cheerio.load(html);
  const struck = collectStruckClasses($);

  return (
    priceFromDesktopSelectors($, struck) ??
    priceFromJsonLd($) ??
    priceFromBuyAt(html) ??
    priceFromEmbeddedState($) ??
    priceFromAtomicNodes($, struck) ??
    priceFromMeta($)
  );
}

// ---------------------------------------------------------------------------------------------
// Title
// ---------------------------------------------------------------------------------------------

const GENERIC_TITLE =
  /^(flipkart(\.com)?|online shopping.*|access denied|just a moment.*|error.*|page not found.*|404.*|something went wrong.*)$/i;

/** Turns "Buy X (Blue, 128 GB) Online at Best Price on Flipkart.com" into "X (Blue, 128 GB)". */
export function cleanFlipkartTitle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let title = normalizeText(raw);

  title = title.replace(/\s*[-|–—:]\s*Flipkart(?:\.com)?\s*$/i, "");
  title = title.replace(/\s+(?:Online\s+)?at\s+(?:the\s+)?Best\s+Price\b.*$/i, "");
  title = title.replace(/\s+Price in India\b.*$/i, "");
  title = title.replace(/^Buy\s+/i, "");
  title = title.replace(/\s+Online$/i, "");
  title = title.replace(/\s*[-|–—:]\s*$/, "").trim();

  if (title.length < 3) return null;
  if (GENERIC_TITLE.test(title)) return null;
  if (/online shopping/i.test(title) && /flipkart/i.test(title)) return null;
  return title;
}

function titleFromJsonLd($: cheerio.CheerioAPI): string | null {
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    try {
      const data = JSON.parse($(script).html() ?? "");
      const queue: unknown[] = Array.isArray(data) ? [...data] : [data];
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item || typeof item !== "object") continue;
        const obj = item as Record<string, unknown>;
        if (Array.isArray(obj["@graph"])) queue.push(...(obj["@graph"] as unknown[]));
        const type = obj["@type"];
        const isProduct = Array.isArray(type) ? type.includes("Product") : type === "Product";
        if (isProduct && typeof obj["name"] === "string") {
          const cleaned = cleanFlipkartTitle(obj["name"]);
          if (cleaned) return cleaned;
        }
      }
    } catch {
      // Malformed JSON-LD is ignored.
    }
  }
  return null;
}

/** Product title of a Flipkart page, or null (the caller then falls back to the URL slug). */
export function parseFlipkartTitle(html: string): string | null {
  if (!html) return null;
  const $ = cheerio.load(html);

  return (
    titleFromJsonLd($) ??
    cleanFlipkartTitle($('meta[property="og:title"]').attr("content")) ??
    cleanFlipkartTitle($('meta[name="title"]').attr("content")) ??
    cleanFlipkartTitle($("h1").first().text()) ??
    cleanFlipkartTitle($("title").first().text())
  );
}

// ---------------------------------------------------------------------------------------------
// Canonical product URL (used to resolve short links from the page that ScraperAPI returns)
// ---------------------------------------------------------------------------------------------

const FLIPKART_PRODUCT_PATH = /\/p\/itm[a-z0-9]+/i;

function decodeHtmlEntities(value: string): string {
  return value.replace(/&amp;/g, "&").replace(/&#38;/g, "&").replace(/&#x26;/gi, "&");
}

export function isFlipkartProductUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return /(^|\.)flipkart\.com$/i.test(parsed.hostname) && FLIPKART_PRODUCT_PATH.test(parsed.pathname);
  } catch {
    return false;
  }
}

/** Reads <link rel=canonical>, og:url or a meta refresh and returns it when it is a Flipkart product URL. */
export function extractFlipkartProductUrlFromHtml(html: string): string | null {
  if (!html) return null;
  const $ = cheerio.load(html);

  const candidates: Array<string | undefined> = [
    $('link[rel="canonical"]').attr("href"),
    $('meta[property="og:url"]').attr("content"),
  ];

  const refresh = $('meta[http-equiv="refresh"]').attr("content");
  const refreshUrl = refresh?.match(/url\s*=\s*['"]?([^'";]+)/i)?.[1];
  candidates.push(refreshUrl);

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const absolute = new URL(decodeHtmlEntities(candidate.trim()), "https://www.flipkart.com").toString();
      if (isFlipkartProductUrl(absolute)) return absolute;
    } catch {
      // ignore unparsable candidates
    }
  }
  return null;
}