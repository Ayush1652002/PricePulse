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
  rewriteFlipkartDlUrl,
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
    const rewrittenUrl = rewriteFlipkartDlUrl(inputUrl);
    const resolvedUrl =
      rewrittenUrl !== inputUrl
        ? rewrittenUrl
        : isFlipkartShortUrl(inputUrl)
        ? await resolveShortUrl(inputUrl)
        : inputUrl;

    const cleanUrl = cleanFlipkartUrl(resolvedUrl);
    const $ = cheerio.load(await fetchHtml(cleanUrl));
    const rawTitle = parseTitle($);
    const title = rawTitle
      ? rawTitle.replace(/\s*[-|]\s*Flipkart\.com$/i, "").trim()
      : null;

    return {
      marketplace: "Flipkart",
      externalId: getExternalId(cleanUrl, "Flipkart"),
      title,
      price: parsePrice($),
      currency: "INR",
    };
  }
}