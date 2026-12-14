import { Redis } from "ioredis";

const redisUrl = process.env.REDIS_URL;

export const redisConnection = redisUrl
  ? {
      url: redisUrl,
      tls: redisUrl.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      keepAlive: 30_000,
      connectTimeout: 10_000,
      retryStrategy: (times: number) => Math.min(times * 500, 10_000),
    }
  : {
      host: process.env.REDIS_HOST || "127.0.0.1",
      port: Number(process.env.REDIS_PORT) || 6379,
      password: process.env.REDIS_PASSWORD || undefined,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      keepAlive: 30_000,
      connectTimeout: 10_000,
      retryStrategy: (times: number) => Math.min(times * 500, 10_000),
    };

/**
 * Performs a fast non-blocking ping to check if Redis is alive.
 * Returns true if connected, false otherwise.
 */
export async function testRedisConnection(): Promise<boolean> {
  const client = redisUrl
    ? new Redis(redisUrl, {
        tls: redisUrl.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined,
        connectTimeout: 3000,
        maxRetriesPerRequest: 1,
        enableReadyCheck: false,
        lazyConnect: true,
      })
    : new Redis({
        host: process.env.REDIS_HOST || "127.0.0.1",
        port: Number(process.env.REDIS_PORT) || 6379,
        password: process.env.REDIS_PASSWORD || undefined,
        connectTimeout: 3000,
        maxRetriesPerRequest: 1,
        enableReadyCheck: false,
        lazyConnect: true,
      });

  client.on("error", () => {});

  try {
    await client.connect();
    await client.ping();
    await client.quit();
    return true;
  } catch {
    try {
      client.disconnect();
    } catch {}
    return false;
  }
}