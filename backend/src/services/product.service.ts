import prisma from "../config/prisma.js";
import { checkTargetPrice } from "./alert.service.js";

export type ListingInput = {
  marketplace: string;
  externalId: string;
  url: string;
  currentPrice: number;
  currency: string;
};

export const trackingInclude = {
  product: {
    include: {
      listings: { include: { marketplace: true } },
    },
  },
  alert: true,
} as const;

export function withDisplayTitle<T extends { customTitle: string | null; product: { title: string } }>(
  tracking: T
): T {
  return {
    ...tracking,
    product: { ...tracking.product, title: tracking.customTitle ?? tracking.product.title },
  };
}

export async function createOrRestartTracking(
  userId: string,
  title: string,
  targetPrice: number,
  listings: ListingInput[]
) {
  return prisma.$transaction(
    async (tx) => {
      let productId: string | null = null;
      const prepared: { input: ListingInput; marketplaceId: string; exists: boolean }[] = [];

      for (const input of listings) {
        const marketplace = await tx.marketplace.upsert({
          where: { name: input.marketplace },
          update: {},
          create: { name: input.marketplace, baseUrl: new URL(input.url).origin },
        });

        const existingListing = await tx.productListing.findUnique({
          where: {
            marketplaceId_externalId: {
              marketplaceId: marketplace.id,
              externalId: input.externalId,
            },
          },
          select: { productId: true },
        });

        if (!productId && existingListing) productId = existingListing.productId;
        prepared.push({ input, marketplaceId: marketplace.id, exists: Boolean(existingListing) });
      }

      const product = productId
        ? await tx.product.findUniqueOrThrow({ where: { id: productId } })
        : await tx.product.create({ data: { title } });

      for (const { input, marketplaceId, exists } of prepared) {
        if (exists) continue;
        const listing = await tx.productListing.create({
          data: {
            externalId: input.externalId,
            url: input.url,
            currentPrice: input.currentPrice,
            lowestObservedPrice: input.currentPrice,
            currency: input.currency,
            productId: product.id,
            marketplaceId,
          },
        });
        await tx.priceHistory.create({
          data: { listingId: listing.id, price: input.currentPrice, currency: input.currency },
        });
      }

      const existingTracking = await tx.trackedProduct.findUnique({
        where: { userId_productId: { userId, productId: product.id } },
      });

      if (existingTracking) {
        if (existingTracking.status !== "STOPPED") return { kind: "conflict" as const };
        const tracking = await tx.trackedProduct.update({
          where: { id: existingTracking.id },
          data: { status: "ACTIVE", targetPrice, customTitle: title },
          include: trackingInclude,
        });
        return { kind: "restarted" as const, tracking };
      }

      const tracking = await tx.trackedProduct.create({
        data: { userId, productId: product.id, customTitle: title, targetPrice, status: "ACTIVE" },
        include: trackingInclude,
      });
      return { kind: "created" as const, tracking };
    },
    { maxWait: 10_000, timeout: 20_000 }
  );
}

export async function removeTrackingAndOrphans(trackingId: string, productId: string) {
  await prisma.$transaction(async (tx) => {
    await tx.notification.deleteMany({ where: { alert: { trackedProductId: trackingId } } });
    await tx.alert.deleteMany({ where: { trackedProductId: trackingId } });
    await tx.trackedProduct.delete({ where: { id: trackingId } });

    const otherTracking = await tx.trackedProduct.count({ where: { productId } });
    if (otherTracking === 0) {
      const listings = await tx.productListing.findMany({
        where: { productId },
        select: { id: true },
      });
      const listingIds = listings.map((l) => l.id);
      if (listingIds.length > 0) {
        await tx.priceHistory.deleteMany({ where: { listingId: { in: listingIds } } });
        await tx.productListing.deleteMany({ where: { id: { in: listingIds } } });
      }
      await tx.product.delete({ where: { id: productId } });
    }
  });
}

export async function fetchFormattedPriceHistory(productId: string) {
  const listings = await prisma.productListing.findMany({
    where: { productId },
    include: {
      marketplace: true,
      priceHistory: { orderBy: { checkedAt: "asc" } },
    },
  });

  return listings
    .flatMap((listing) =>
      listing.priceHistory.map((entry) => ({
        id: entry.id,
        price: entry.price,
        currency: entry.currency,
        checkedAt: entry.checkedAt,
        listing: {
          id: listing.id,
          marketplace: {
            id: listing.marketplace.id,
            name: listing.marketplace.name,
            baseUrl: listing.marketplace.baseUrl,
          },
        },
      }))
    )
    .sort((a, b) => new Date(a.checkedAt).getTime() - new Date(b.checkedAt).getTime());
}

export async function reevaluateListings(trackingId: string, listings: { id: string; currentPrice: unknown }[]) {
  for (const listing of listings) {
    await checkTargetPrice(listing.id, Number(listing.currentPrice));
  }
  return prisma.trackedProduct.findUnique({ where: { id: trackingId }, include: trackingInclude });
}