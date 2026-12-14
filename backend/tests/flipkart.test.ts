import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  parseFlipkartPrice,
  parseFlipkartTitle,
  cleanFlipkartTitle,
  isFlipkartBlockedHtml,
  extractFlipkartProductUrlFromHtml,
} from "../src/services/marketplaces/flipkart.parser.js";
import { resolveShortUrl, fetchFlipkartPage } from "../src/services/marketplaces/helpers.js";
import { FlipkartAdapter } from "../src/services/marketplaces/flipkart.adapter.js";

// The exact nodes ScraperAPI returns for Flipkart without render=true (React Native Web / mweb).
const SELLING_NODE = `<div class="v1zwn21n v1zwn2e _1psv1zeb9 _1psv1ze0 _1psv1zekc" font="s">₹309</div>`;
const BUY_AT_NODE = `<div class="v1zwn21p v1zwn26 _1psv1zeb9 _1psv1ze0 _1psv1zeko">Buy at ₹309</div>`;
// Strikethrough MRP: a sibling node with the same atomic class and no struck marker the parser could rely on.
const MRP_NODE = `<div class="v1zwn21n v1zwn2e _1psv1zeb9 _1psv1ze0 _1psv1zekc" font="s">₹397</div>`;
const EMI_NODE = `<div class="v1zwn21n _1psv1zekc">₹17/month</div>`;
const EMI_SPLIT = `<div><div class="v1zwn21n _1psv1zekc">₹17</div><div class="v1zwn21n">/month</div></div>`;

const LONG_URL =
  "https://www.flipkart.com/tecno-pova-curve-2-5g-mystic-purple-128-gb/p/itm1160d6853298d?pid=MOBHK67SYBZBUMKW";

const FILLER = "<!-- filler -->".repeat(120);

function page(body: string, head = "") {
  return `<!doctype html><html><head><title>TECNO POVA Curve 2 5G (Mystic Purple, 128 GB) Price in India - Buy TECNO POVA Curve 2 5G (Mystic Purple, 128 GB) Online - Flipkart.com</title>${head}</head><body>${FILLER}<div id="root">${body}</div></body></html>`;
}

const atomicPage = (inner: string) => page(inner);

describe("parseFlipkartPrice – ScraperAPI atomic CSS HTML", () => {
  it("returns the selling price 309, not the MRP 397 or the EMI 17", () => {
    const html = atomicPage(
      `<div>${SELLING_NODE}${MRP_NODE}</div>${EMI_NODE}<div>${BUY_AT_NODE}</div>`
    );
    expect(parseFlipkartPrice(html)).toBe(309);
  });

  it("uses the 'Buy at ₹N' button even when React splits the text with comment nodes", () => {
    const html = atomicPage(`<div class="_1psv1zeko">Buy at <!-- -->₹<!-- -->309</div><div>${MRP_NODE}</div>`);
    expect(parseFlipkartPrice(html)).toBe(309);
  });

  it("without a Buy button: picks the lower of the selling/MRP pair (selling first)", () => {
    const html = atomicPage(`<div>${EMI_NODE}</div><div>${SELLING_NODE}${MRP_NODE}</div>`);
    expect(parseFlipkartPrice(html)).toBe(309);
  });

  it("without a Buy button: picks the lower of the pair when the MRP comes first", () => {
    const html = atomicPage(`<div>${MRP_NODE}${SELLING_NODE}</div>${EMI_NODE}`);
    expect(parseFlipkartPrice(html)).toBe(309);
  });

  it("ignores an EMI amount that is split over two nodes (₹17 + /month)", () => {
    const html = atomicPage(`${EMI_SPLIT}<div>${SELLING_NODE}${MRP_NODE}</div>`);
    expect(parseFlipkartPrice(html)).toBe(309);
  });

  it("ignores the MRP when the page's own CSS marks its class as line-through", () => {
    const html = atomicPage(
      `<style>._1psv1zekk{text-decoration:line-through;color:#888}</style>` +
        `<div>${SELLING_NODE}<div class="v1zwn21n _1psv1zekk _1psv1zekc">₹397</div></div>${EMI_NODE}`
    );
    expect(parseFlipkartPrice(html)).toBe(309);
  });

  it("ignores an inline line-through MRP and a <del> MRP", () => {
    const inline = atomicPage(
      `<div>${SELLING_NODE}<div style="text-decoration: line-through" class="_1psv1zekc">₹397</div></div>`
    );
    expect(parseFlipkartPrice(inline)).toBe(309);

    const del = atomicPage(`<div>${SELLING_NODE}<del class="_1psv1zekc"><span>₹397</span></del></div>`);
    expect(parseFlipkartPrice(del)).toBe(309);
  });

  it("returns null instead of guessing when only EMI / MRP-like amounts exist", () => {
    expect(parseFlipkartPrice(atomicPage(EMI_NODE))).toBeNull();
    expect(parseFlipkartPrice(atomicPage(`<div>Starting at ₹17/month</div><p>₹88 off</p>`))).toBeNull();
    expect(parseFlipkartPrice("<html><body><p>Hello</p></body></html>")).toBeNull();
    expect(parseFlipkartPrice("")).toBeNull();
  });

  it("handles Indian digit grouping in the Buy button", () => {
    expect(parseFlipkartPrice(atomicPage(`<div>Buy at ₹1,29,999</div>`))).toBe(129999);
  });
});

describe("parseFlipkartPrice – desktop, JSON-LD and embedded state", () => {
  it("reads the desktop selling price and skips the strikethrough MRP", () => {
    const html = page(
      `<div class="Nx9bqj CxhGGd">₹1,499</div><div class="yRaY8j A6+E6v">₹1,999</div><div class="UkUFwK">25% off</div>`
    );
    expect(parseFlipkartPrice(html)).toBe(1499);
  });

  it("reads the legacy ._30jeq3 selling price", () => {
    const html = page(`<div class="_30jeq3 _16Jk6d">₹2,499</div><div class="_3I-UTR">₹3,999</div>`);
    expect(parseFlipkartPrice(html)).toBe(2499);
  });

  it("skips a desktop-class node that is an EMI snippet", () => {
    const html = page(`<div class="Nx9bqj">₹17/month</div><div class="Nx9bqj">₹509</div>`);
    expect(parseFlipkartPrice(html)).toBe(509);
  });

  it("reads JSON-LD offers.price", () => {
    const html = page(
      "",
      `<script type="application/ld+json">{"@type":"Product","name":"X","offers":{"@type":"Offer","price":"309","priceCurrency":"INR"}}</script>`
    );
    expect(parseFlipkartPrice(html)).toBe(309);
  });

  it("reads JSON-LD inside @graph", () => {
    const html = page(
      "",
      `<script type="application/ld+json">{"@graph":[{"@type":"WebSite"},{"@type":"Product","offers":[{"price":309}]}]}</script>`
    );
    expect(parseFlipkartPrice(html)).toBe(309);
  });

  it("reads finalPrice from embedded JSON state and never the mrp or emi keys", () => {
    const state = `window.__INITIAL_STATE__ = {"pricing":{"mrp":{"value":397},"emi":{"value":17},"finalPrice":{"value":309,"currency":"INR"}}};`;
    expect(parseFlipkartPrice(page(`<script>${state}</script>`))).toBe(309);
  });

  it("reads finalPrice from escaped JSON strings", () => {
    const state = `window.x = "{\\"pricing\\":{\\"mrp\\":{\\"value\\":397},\\"finalPrice\\":{\\"value\\":309}}}";`;
    expect(parseFlipkartPrice(page(`<script>${state}</script>`))).toBe(309);
  });

  it("does not use embedded state that only has mrp / emi", () => {
    const state = `window.__INITIAL_STATE__ = {"pricing":{"mrp":{"value":397},"emi":{"value":17}}};`;
    expect(parseFlipkartPrice(page(`<script>${state}</script>`))).toBeNull();
  });
});

describe("Flipkart title", () => {
  it("cleans the usual <title> / og:title formats", () => {
    expect(
      cleanFlipkartTitle(
        "TECNO POVA Curve 2 5G (Mystic Purple, 128 GB) Price in India - Buy TECNO POVA Curve 2 5G (Mystic Purple, 128 GB) Online - Flipkart.com"
      )
    ).toBe("TECNO POVA Curve 2 5G (Mystic Purple, 128 GB)");
    expect(cleanFlipkartTitle("realme P3 5G (6 GB RAM, 128 GB) Online at Best Price On Flipkart.com")).toBe(
      "realme P3 5G (6 GB RAM, 128 GB)"
    );
    expect(cleanFlipkartTitle("Buy Boat Airdopes 141 Online at Best Price in India - Flipkart.com")).toBe(
      "Boat Airdopes 141"
    );
    expect(cleanFlipkartTitle("Some Product | Flipkart.com")).toBe("Some Product");
  });

  it("rejects generic / blocked titles", () => {
    expect(cleanFlipkartTitle("Flipkart.com")).toBeNull();
    expect(cleanFlipkartTitle("Access Denied")).toBeNull();
    expect(
      cleanFlipkartTitle("Online Shopping India | Buy Mobiles, Electronics, Appliances, Clothing and More Online at Flipkart.com")
    ).toBeNull();
    expect(cleanFlipkartTitle(undefined)).toBeNull();
  });

  it("prefers JSON-LD name, then og:title, then <title>", () => {
    const ld = page("", `<script type="application/ld+json">{"@type":"Product","name":"Exact Name (Blue)"}</script>`);
    expect(parseFlipkartTitle(ld)).toBe("Exact Name (Blue)");

    const og = page("", `<meta property="og:title" content="OG Name Online at Best Price On Flipkart.com">`);
    expect(parseFlipkartTitle(og)).toBe("OG Name");

    expect(parseFlipkartTitle(page(""))).toBe("TECNO POVA Curve 2 5G (Mystic Purple, 128 GB)");
  });
});

describe("Flipkart blocked-page detection and canonical URL", () => {
  it("detects the Akamai block page", () => {
    expect(isFlipkartBlockedHtml(`<html><body>Wow, looks like all of India is here!</body></html>`)).toBe(true);
    expect(isFlipkartBlockedHtml(`<html><title>Access Denied</title></html>`)).toBe(true);
  });

  it("does not reject a product page that mentions a homepage phrase in its meta description", () => {
    const html = page(
      `${SELLING_NODE}${BUY_AT_NODE}`,
      `<meta name="description" content="Online Shopping Site for Mobiles, Electronics, Furniture">`
    );
    expect(isFlipkartBlockedHtml(html)).toBe(false);
  });

  it("rejects the generic homepage", () => {
    expect(isFlipkartBlockedHtml(`<title>Online Shopping India | Buy Mobiles, Electronics</title>`)).toBe(true);
  });

  it("reads the canonical product URL", () => {
    const html = page("", `<link rel="canonical" href="${LONG_URL.replace("?", "?lid=1&amp;")}">`);
    expect(extractFlipkartProductUrlFromHtml(html)).toContain("/p/itm1160d6853298d");
    expect(extractFlipkartProductUrlFromHtml(page(""))).toBeNull();
    expect(
      extractFlipkartProductUrlFromHtml(page("", `<link rel="canonical" href="https://evil.example.com/x/p/itm123">`))
    ).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------
// Network behaviour (fetch is mocked; nothing here touches the internet)
// ------------------------------------------------------------------------------------------

const AKAMAI_429 = () =>
  new Response("<html><body>Wow, looks like all of India is here!</body></html>", { status: 429 });

const PRODUCT_HTML = page(
  `<div>${SELLING_NODE}${MRP_NODE}</div>${EMI_NODE}<div>${BUY_AT_NODE}</div>`,
  `<link rel="canonical" href="${LONG_URL}">`
);

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function stubFetch(handler: Handler) {
  const mock = vi.fn(async (input: string | URL, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal("fetch", mock);
  return mock;
}

const isScraper = (url: string) => url.startsWith("https://api.scraperapi.com/");
const targetOf = (url: string) => new URL(url).searchParams.get("url");

describe("Flipkart fetching through ScraperAPI", () => {
  beforeEach(() => {
    process.env.SCRAPER_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.SCRAPER_API_KEY;
    vi.unstubAllGlobals();
  });

  it("long URL: goes straight to ScraperAPI, without country_code or render", async () => {
    const mock = stubFetch((url) => (isScraper(url) ? new Response(PRODUCT_HTML) : AKAMAI_429()));

    const result = await fetchFlipkartPage(LONG_URL);

    expect(result.html).toBe(PRODUCT_HTML);
    expect(mock).toHaveBeenCalledTimes(1);
    const called = new URL(String(mock.mock.calls[0]?.[0]));
    expect(called.host).toBe("api.scraperapi.com");
    expect(called.searchParams.get("api_key")).toBe("test-key");
    expect(called.searchParams.has("country_code")).toBe(false);
    expect(called.searchParams.has("render")).toBe(false);
    expect(called.searchParams.get("url")).toBe(
      "https://www.flipkart.com/tecno-pova-curve-2-5g-mystic-purple-128-gb/p/itm1160d6853298d?pid=MOBHK67SYBZBUMKW"
    );
  });

  it("retries ScraperAPI once after a 500", async () => {
    let calls = 0;
    stubFetch((url) => {
      if (!isScraper(url)) return AKAMAI_429();
      calls++;
      return calls === 1 ? new Response("fail", { status: 500 }) : new Response(PRODUCT_HTML);
    });

    const result = await fetchFlipkartPage(LONG_URL);
    expect(result.html).toBe(PRODUCT_HTML);
    expect(calls).toBe(2);
  });

  it("does not retry a 403 (plan / key problem) and falls back to a direct request", async () => {
    let scraperCalls = 0;
    stubFetch((url) => {
      if (isScraper(url)) {
        scraperCalls++;
        return new Response("forbidden", { status: 403 });
      }
      return new Response(PRODUCT_HTML);
    });

    const result = await fetchFlipkartPage(LONG_URL);
    expect(result.html).toBe(PRODUCT_HTML);
    expect(scraperCalls).toBe(1);
  });

  it("throws when every route is blocked", async () => {
    stubFetch(() => AKAMAI_429());
    await expect(fetchFlipkartPage(LONG_URL)).rejects.toThrow(/Unable to fetch Flipkart/);
  });

  it("without SCRAPER_API_KEY only a direct request is made", async () => {
    delete process.env.SCRAPER_API_KEY;
    const mock = stubFetch(() => new Response(PRODUCT_HTML));
    await fetchFlipkartPage(LONG_URL);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(String(mock.mock.calls[0]?.[0])).toBe(
      "https://www.flipkart.com/tecno-pova-curve-2-5g-mystic-purple-128-gb/p/itm1160d6853298d?pid=MOBHK67SYBZBUMKW"
    );
  });
});

describe("Flipkart short link resolution", () => {
  beforeEach(() => {
    process.env.SCRAPER_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.SCRAPER_API_KEY;
    vi.unstubAllGlobals();
  });

  it("/dl/ links are rewritten without any request", async () => {
    const mock = stubFetch(() => AKAMAI_429());
    await expect(
      resolveShortUrl("https://dl.flipkart.com/dl/tecno-pova-curve-2-5g-mystic-purple-128-gb/p/itm1160d6853298d?pid=MOBHK67SYBZBUMKW")
    ).resolves.toBe(LONG_URL);
    expect(mock).not.toHaveBeenCalled();
  });

  it("/s/ link: follows the redirect by hand when Akamai lets it through", async () => {
    const mock = stubFetch((url) =>
      url === "https://dl.flipkart.com/s/otkxZtuuuN"
        ? new Response(null, { status: 302, headers: { location: LONG_URL } })
        : AKAMAI_429()
    );

    await expect(resolveShortUrl("https://dl.flipkart.com/s/otkxZtuuuN")).resolves.toBe(LONG_URL);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("/s/ link: falls back to ScraperAPI when Render's IP gets a 429", async () => {
    const mock = stubFetch((url) => {
      if (isScraper(url)) {
        expect(targetOf(url)).toBe("https://dl.flipkart.com/s/otkxZtuuuN");
        return new Response(PRODUCT_HTML);
      }
      return AKAMAI_429();
    });

    const resolved = await resolveShortUrl("https://dl.flipkart.com/s/otkxZtuuuN");
    expect(resolved).toBe(LONG_URL);
    expect(mock.mock.calls.some(([u]) => isScraper(String(u)))).toBe(true);
  });

  it("fkrt.it link: redirect chain through dl.flipkart.com ends on the product", async () => {
    stubFetch((url) => {
      if (url === "https://fkrt.it/abc123")
        return new Response(null, { status: 301, headers: { location: "https://dl.flipkart.com/s/otkxZtuuuN" } });
      if (url === "https://dl.flipkart.com/s/otkxZtuuuN")
        return new Response(null, { status: 302, headers: { location: LONG_URL } });
      return AKAMAI_429();
    });
    await expect(resolveShortUrl("https://fkrt.it/abc123")).resolves.toBe(LONG_URL);
  });

  it("returns the short URL unchanged when nothing can resolve it", async () => {
    stubFetch(() => AKAMAI_429());
    await expect(resolveShortUrl("https://dl.flipkart.com/s/otkxZtuuuN")).resolves.toBe(
      "https://dl.flipkart.com/s/otkxZtuuuN"
    );
  });

  it("never walks into an unsupported website", async () => {
    const mock = stubFetch((url) =>
      url.startsWith("https://dl.flipkart.com/")
        ? new Response(null, { status: 302, headers: { location: "https://evil.example.com/p/itm123" } })
        : AKAMAI_429()
    );
    await resolveShortUrl("https://dl.flipkart.com/s/otkxZtuuuN");
    expect(mock.mock.calls.some(([u]) => String(u).includes("evil.example.com"))).toBe(false);
  });
});

describe("FlipkartAdapter end to end", () => {
  const adapter = new FlipkartAdapter();

  beforeEach(() => {
    process.env.SCRAPER_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.SCRAPER_API_KEY;
    vi.unstubAllGlobals();
  });

  it("canHandle accepts every Flipkart link format", () => {
    expect(adapter.canHandle(LONG_URL)).toBe(true);
    expect(adapter.canHandle("https://dl.flipkart.com/dl/x/p/itm123?pid=ABC")).toBe(true);
    expect(adapter.canHandle("https://dl.flipkart.com/s/otkxZtuuuN")).toBe(true);
    expect(adapter.canHandle("https://fkrt.it/abc123")).toBe(true);
    expect(adapter.canHandle("https://www.amazon.in/dp/B0ABCDE123")).toBe(false);
  });

  it("long URL: title + selling price 309", async () => {
    stubFetch((url) => (isScraper(url) ? new Response(PRODUCT_HTML) : AKAMAI_429()));
    const product = await adapter.getProduct(LONG_URL);
    expect(product).toEqual({
      marketplace: "Flipkart",
      externalId: "MOBHK67SYBZBUMKW",
      title: "TECNO POVA Curve 2 5G (Mystic Purple, 128 GB)",
      price: 309,
      currency: "INR",
    });
  });

  it("/dl/ URL: resolves locally and fetches the product", async () => {
    stubFetch((url) => (isScraper(url) ? new Response(PRODUCT_HTML) : AKAMAI_429()));
    const product = await adapter.getProduct(
      "https://dl.flipkart.com/dl/tecno-pova-curve-2-5g-mystic-purple-128-gb/p/itm1160d6853298d?pid=MOBHK67SYBZBUMKW"
    );
    expect(product.price).toBe(309);
    expect(product.externalId).toBe("MOBHK67SYBZBUMKW");
  });

  it("/s/ short URL blocked by Akamai: one ScraperAPI call gives title, price and the pid", async () => {
    const mock = stubFetch((url) => (isScraper(url) ? new Response(PRODUCT_HTML) : AKAMAI_429()));
    const product = await adapter.getProduct("https://dl.flipkart.com/s/otkxZtuuuN");

    expect(product.price).toBe(309);
    expect(product.title).toBe("TECNO POVA Curve 2 5G (Mystic Purple, 128 GB)");
    expect(product.externalId).toBe("MOBHK67SYBZBUMKW");
    expect(mock.mock.calls.filter(([u]) => isScraper(String(u)))).toHaveLength(1);
  });

  it("shared text around the URL is accepted", async () => {
    stubFetch((url) => (isScraper(url) ? new Response(PRODUCT_HTML) : AKAMAI_429()));
    const product = await adapter.getProduct(`Check this out! ${LONG_URL} cheap deal.`);
    expect(product.price).toBe(309);
  });

  it("when fetching fails: slug title, price null, and the stale share-link price is NOT used", async () => {
    stubFetch(() => AKAMAI_429());
    const ctx = Buffer.from(JSON.stringify({ displayPrice: 999 })).toString("base64");
    const product = await adapter.getProduct(`${LONG_URL}&ctx=${encodeURIComponent(ctx)}`);

    expect(product.title).toBe("Tecno Pova Curve 2 5G Mystic Purple 128 GB");
    expect(product.price).toBeNull();
    expect(product.externalId).toBe("MOBHK67SYBZBUMKW");
  });

  it("short URL that cannot be resolved at all throws (so the worker retries)", async () => {
    stubFetch(() => AKAMAI_429());
    await expect(adapter.getProduct("https://dl.flipkart.com/s/otkxZtuuuN")).rejects.toThrow();
  });
});