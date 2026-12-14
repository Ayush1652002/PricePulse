import * as cheerio from "cheerio";
import type { MarketplaceAdapter, ProductData } from "./types.js";
import {
  cleanFlipkartUrl,
  extractFirstUrl,
  extractFlipkartFallbackFromUrl,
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
    const urlFallback = extractFlipkartFallbackFromUrl(resolvedUrl);

    try {
      const $ = cheerio.load(await fetchHtml(cleanUrl));
      const rawTitle = parseTitle($);
      const title = rawTitle
        ? rawTitle.replace(/\s*[-|]\s*Flipkart\.com$/i, "").trim()
        : urlFallback.title;
      const price = parsePrice($) ?? urlFallback.price;

      return {
        marketplace: "Flipkart",
        externalId: getExternalId(cleanUrl, "Flipkart"),
        title,
        price,
        currency: "INR",
      };
    } catch (error) {
      if (urlFallback.title || urlFallback.price !== null) {
        return {
          marketplace: "Flipkart",
          externalId: getExternalId(cleanUrl, "Flipkart"),
          title: urlFallback.title,
          price: urlFallback.price,
          currency: "INR",
        };
      }
      throw error;
    }
  }
}