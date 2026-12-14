import * as cheerio from "cheerio";
import type { MarketplaceAdapter, ProductData } from "./types.js";
import {
  cleanFlipkartUrl,
  extractFirstUrl,
  fetchHtml,
  getExternalId,
  isFlipkartShortUrl,
  parsePrice,
  parseTitle,
  resolveShortUrl,
} from "./helpers.js";

export class FlipkartAdapter implements MarketplaceAdapter {
  canHandle(url: string) {
    const clean = extractFirstUrl(url);
    const hostname = new URL(clean).hostname.toLowerCase();
    return (
      hostname === "flipkart.com" ||
      hostname.endsWith(".flipkart.com") ||
      hostname === "fkrt.it" ||
      hostname.endsWith(".fkrt.it")
    );
  }

  async getProduct(url: string): Promise<ProductData> {
    const inputUrl = extractFirstUrl(url);
    // Resolve dl.flipkart.com / fkrt.it short links first so pid / itm ID is extracted accurately
    const resolvedUrl = isFlipkartShortUrl(inputUrl)
      ? await resolveShortUrl(inputUrl)
      : inputUrl;

    const cleanUrl = cleanFlipkartUrl(resolvedUrl);
    const $ = cheerio.load(await fetchHtml(cleanUrl));

    return {
      marketplace: "Flipkart",
      externalId: getExternalId(cleanUrl, "Flipkart"),
      title: parseTitle($),
      price: parsePrice($),
      currency: "INR",
    };
  }
}