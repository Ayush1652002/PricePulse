import { AmazonAdapter } from "./amazon.adapter.js";
import { FlipkartAdapter } from "./flipkart.adapter.js";
import { SimpleMarketplaceAdapter } from "./simple.adapter.js";
import type { MarketplaceAdapter } from "./types.js";
import { extractFirstUrl } from "./helpers.js";

export const marketplaceAdapters: MarketplaceAdapter[] = [
  new AmazonAdapter(),
  new FlipkartAdapter(),
  new SimpleMarketplaceAdapter("Croma", ["croma.com"]),
  new SimpleMarketplaceAdapter("eBay", ["ebay.com", "ebay.in"]),
];

export function findMarketplaceAdapter(url: string): MarketplaceAdapter | undefined {
  const cleanUrl = extractFirstUrl(url);
  if (/^https?:\/\/(www\.)?amzn\.(in|to|com|eu)\/d\//i.test(cleanUrl)) {
    return marketplaceAdapters.find((adapter) =>
      adapter.canHandle("https://www.amazon.in/dp/B000000000")
    );
  }

  return marketplaceAdapters.find((adapter) => adapter.canHandle(cleanUrl));
}