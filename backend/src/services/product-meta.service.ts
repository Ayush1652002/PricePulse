import { findMarketplaceAdapter } from "./marketplaces/index.js";
import { extractFirstUrl } from "./marketplaces/helpers.js";

export function detectMarketplace(url: string): string | null {
  try {
    const clean = extractFirstUrl(url);
    const hostname = new URL(clean).hostname.toLowerCase();

    if (hostname.includes("amazon") || hostname.includes("amzn")) return "Amazon";
    if (hostname.includes("flipkart") || hostname.includes("fkrt")) return "Flipkart";
    if (hostname.includes("croma")) return "Croma";
    if (hostname.includes("ebay")) return "eBay";
  } catch {}

  return null;
}

export async function getProductMeta(url: string) {
  const clean = extractFirstUrl(url);
  const adapter = findMarketplaceAdapter(clean);

  if (!adapter) {
    throw new Error(
      "This marketplace is not supported for automatic fetching. Enter the price manually."
    );
  }

  return adapter.getProduct(clean);
}