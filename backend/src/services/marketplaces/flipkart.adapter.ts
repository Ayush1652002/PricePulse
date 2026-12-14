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
      const parsedPrice = parseFlipkartPrice(page.html);
      if (parsedPrice === null) {
        const text = page.html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
        console.warn("[Flipkart] price not found", {
          finalUrl: page.finalUrl,
          htmlLength: page.html.length,
          title: page.html.match(/<title[^>]*>([^<]*)/i)?.[1]?.slice(0, 120),
          rupeeSnippets: (text.match(/.{0,40}₹\s*[\d,]+.{0,25}/g) ?? []).slice(0, 8),
        });
      }

      return {
        marketplace: "Flipkart",
        externalId: getExternalId(page.finalUrl, "Flipkart"),
        title:
          parseFlipkartTitle(page.html) ??
          extractFlipkartFallbackFromUrl(page.finalUrl).title ??
          slugTitle,
        price: parsedPrice,
        currency: "INR",
      };
    } catch (error) {
      console.warn("[Flipkart] fetch failed:", error instanceof Error ? error.message : error);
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