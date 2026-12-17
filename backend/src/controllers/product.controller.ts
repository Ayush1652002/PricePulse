import { Request, Response } from "express";
import { z } from "zod";
import prisma from "../config/prisma.js";
import { checkTargetPrice } from "../services/alert.service.js";
import { extractFirstUrl } from "../services/marketplaces/helpers.js";
import {
  createOrRestartTracking,
  fetchFormattedPriceHistory,
  reevaluateListings,
  removeTrackingAndOrphans,
  trackingInclude,
  withDisplayTitle,
} from "../services/product.service.js";

const createProductSchema = z.object({
  title: z.string().min(1),
  targetPrice: z.number().positive(),
  listings: z
    .array(
      z.object({
        marketplace: z.string().min(1),
        externalId: z.string().min(1),
        url: z.string().transform((v) => extractFirstUrl(v)).pipe(z.string().url()),
        currentPrice: z.number().positive(),
        currency: z.string().min(1).default("INR"),
      })
    )
    .min(1),
});

const updateTrackingSchema = z.object({
  title: z.string().min(1).optional(),
  targetPrice: z.number().positive().optional(),
  status: z.enum(["ACTIVE", "PAUSED", "STOPPED"]).optional(),
});

const updatePriceSchema = z.object({
  price: z.number().positive(),
  currency: z.string().min(1),
});

const getUserId = (req: Request) => (req as any).user.userId as string;

function handleError(res: Response, error: unknown, zodMsg: string, fallbackMsg = "Internal server error.") {
  if (error instanceof z.ZodError) return res.status(400).json({ message: zodMsg, errors: error.issues });
  if ((error as { code?: string })?.code === "P2002") {
    return res.status(409).json({ message: "You are already tracking this product." });
  }
  console.error(error);
  return res.status(500).json({ message: fallbackMsg });
}

export async function createProduct(req: Request, res: Response) {
  try {
    const data = createProductSchema.parse(req.body);
    const outcome = await createOrRestartTracking(getUserId(req), data.title, data.targetPrice, data.listings);

    if (outcome.kind === "conflict") {
      return res.status(409).json({ message: "You are already tracking this product." });
    }
    const status = outcome.kind === "restarted" ? 200 : 201;
    const message = outcome.kind === "restarted" ? "Product tracking restarted." : "Product added and tracking started.";
    return res.status(status).json({ message, tracking: withDisplayTitle(outcome.tracking) });
  } catch (error) {
    return handleError(res, error, "Invalid product data.");
  }
}

export async function getProducts(req: Request, res: Response) {
  try {
    const products = await prisma.trackedProduct.findMany({
      where: { userId: getUserId(req) },
      include: trackingInclude,
      orderBy: { createdAt: "desc" },
    });
    return res.status(200).json({ products: products.map(withDisplayTitle) });
  } catch (error) {
    return handleError(res, error, "Invalid request.");
  }
}

export async function getProduct(req: Request, res: Response) {
  try {
    const tracking = await prisma.trackedProduct.findFirst({
      where: { userId: getUserId(req), productId: req.params.id as string },
      include: trackingInclude,
    });
    if (!tracking) return res.status(404).json({ message: "Product not found." });
    return res.status(200).json({ tracking: withDisplayTitle(tracking) });
  } catch (error) {
    return handleError(res, error, "Invalid request.");
  }
}

export async function updateTracking(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    const id = req.params.id as string;
    const data = updateTrackingSchema.parse(req.body);

    const tracking = await prisma.trackedProduct.findFirst({ where: { userId, productId: id } });
    if (!tracking) return res.status(404).json({ message: "Tracking record not found." });

    let updated = await prisma.trackedProduct.update({
      where: { id: tracking.id },
      data: {
        ...(data.title !== undefined ? { customTitle: data.title } : {}),
        ...(data.targetPrice !== undefined ? { targetPrice: data.targetPrice } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
      },
      include: trackingInclude,
    });

    if ((data.targetPrice !== undefined || data.status === "ACTIVE") && updated.status === "ACTIVE") {
      const refreshed = await reevaluateListings(tracking.id, updated.product.listings);
      if (refreshed) updated = refreshed;
    }

    return res.status(200).json({ message: "Tracking updated successfully.", tracking: withDisplayTitle(updated) });
  } catch (error) {
    return handleError(res, error, "Invalid tracking data.");
  }
}

export async function deleteTracking(req: Request, res: Response) {
  try {
    const productId = req.params.id as string;
    const tracking = await prisma.trackedProduct.findFirst({ where: { userId: getUserId(req), productId } });
    if (!tracking) return res.status(404).json({ message: "Tracking record not found." });

    await removeTrackingAndOrphans(tracking.id, productId);
    return res.status(200).json({ message: "Product deleted successfully." });
  } catch (error) {
    return handleError(res, error, "Invalid request.", "Failed to delete product.");
  }
}

export async function getPriceHistory(req: Request, res: Response) {
  try {
    const id = req.params.id as string;
    const tracking = await prisma.trackedProduct.findFirst({ where: { userId: getUserId(req), productId: id } });
    if (!tracking) return res.status(404).json({ message: "Product not found." });

    const history = await fetchFormattedPriceHistory(id);
    return res.status(200).json({ history });
  } catch (error) {
    return handleError(res, error, "Invalid request.");
  }
}

export async function updatePrice(req: Request, res: Response) {
  try {
    const userId = getUserId(req);
    const id = req.params.id as string;
    const priceData = updatePriceSchema.parse(req.body);

    const tracking = await prisma.trackedProduct.findFirst({ where: { userId, productId: id, status: "ACTIVE" } });
    if (!tracking) return res.status(404).json({ message: "Product is not actively tracked." });

    const otherTrackers = await prisma.trackedProduct.count({ where: { productId: id, userId: { not: userId } } });
    if (otherTrackers > 0) {
      return res.status(403).json({
        message: "This product is also tracked by other users, so its price is updated automatically and cannot be edited manually.",
      });
    }

    const listing = await prisma.productListing.findFirst({ where: { productId: id } });
    if (!listing) return res.status(404).json({ message: "Product listing not found." });

    const updatedListing = await prisma.productListing.update({
      where: { id: listing.id },
      data: {
        previousPrice: listing.currentPrice,
        currentPrice: priceData.price,
        currency: priceData.currency,
        lastCheckedAt: new Date(),
        lowestObservedPrice:
          Number(priceData.price) < Number(listing.lowestObservedPrice) ? priceData.price : listing.lowestObservedPrice,
      },
      include: { marketplace: true, product: true },
    });

    await prisma.priceHistory.create({
      data: { listingId: listing.id, price: priceData.price, currency: priceData.currency },
    });
    await checkTargetPrice(listing.id, priceData.price);

    return res.status(200).json({ message: "Product price updated successfully.", listing: updatedListing });
  } catch (error) {
    return handleError(res, error, "Invalid price data.");
  }
}