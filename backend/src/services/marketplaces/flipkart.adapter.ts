import type { MarketplaceAdapter, ProductData } from "./types.js";
import {
  cleanFlipkartUrl,
  extractFirstUrl,
  extractFlipkartFallbackFromUrl,
  fetchFlipkartPage,
  getExternalId,
  rewriteFlipkartDlUrl,
} from "./helpers.js";
import { parseFlipkartPrice, parseFlipkartTitle } from "./flipkart.parser.js";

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

    // The slug of a long URL gives a readable title even when the page cannot be fetched.
    // A price is deliberately NOT taken from the URL: the `ctx` value in share links is the price
    // at the moment of sharing, and the BullMQ worker would store that stale number as today's price.
    const slugTitle = extractFlipkartFallbackFromUrl(rewrittenUrl).title;

    try {
      const page = await fetchFlipkartPage(inputUrl);

      return {
        marketplace: "Flipkart",
        externalId: getExternalId(page.finalUrl, "Flipkart"),
        title:
          parseFlipkartTitle(page.html) ??
          extractFlipkartFallbackFromUrl(page.finalUrl).title ??
          slugTitle,
        price: parseFlipkartPrice(page.html),
        currency: "INR",
      };
    } catch (error) {
      if (slugTitle) {
        return {
          marketplace: "Flipkart",
          externalId: getExternalId(cleanFlipkartUrl(rewrittenUrl), "Flipkart"),
          title: slugTitle,
          price: null,
          currency: "INR",
        };
      }
      throw error;
    }
  }
}