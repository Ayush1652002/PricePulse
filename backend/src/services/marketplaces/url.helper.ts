export const ALLOWED_REDIRECT_HOST = /(^|\.)(amazon\.[a-z.]+|flipkart\.com)$/i;

export function extractFirstUrl(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/https?:\/\/[^\s<>"'\])]+/i);
  if (match) {
    return match[0].replace(/[.,;!?)]+$/, "");
  }
  return trimmed;
}

export function isAmazonShortUrl(url: string): boolean {
  return /^https?:\/\/(www\.)?amzn\.(in|to|com|eu)\/d\//i.test(url);
}

export function isFlipkartShortUrl(url: string): boolean {
  return /^https?:\/\/(www\.)?(dl\.flipkart\.com|fkrt\.it)\//i.test(url);
}

export function isShortUrl(url: string): boolean {
  return /^https?:\/\/(www\.)?(amzn\.(in|to|com|eu)|dl\.flipkart\.com|fkrt\.it)\//i.test(url);
}

export function isAllowedRedirectTarget(url: string): boolean {
  try {
    return ALLOWED_REDIRECT_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function rewriteFlipkartDlUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname.toLowerCase() === "dl.flipkart.com" &&
      parsed.pathname.startsWith("/dl/")
    ) {
      const cleanPath = parsed.pathname.replace(/^\/dl\//, "/");
      const rewritten = new URL(`https://www.flipkart.com${cleanPath}`);
      rewritten.search = parsed.search;
      return rewritten.toString();
    }
  } catch {}
  return url;
}

export function getExternalId(url: string, marketplace: string) {
  const parsed = new URL(url);

  if (marketplace === "Amazon") {
    const match = parsed.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    if (match) return match[1];
  }

  if (marketplace === "Flipkart") {
    const pid = parsed.searchParams.get("pid");
    if (pid) return pid;
    const match = parsed.pathname.match(/\/p\/(itm[a-zA-Z0-9]+)/i);
    if (match) return match[1];
  }

  return `url-${Buffer.from(parsed.toString()).toString("base64url").slice(0, 40)}`;
}

export function cleanAmazonUrl(url: string) {
  const parsed = new URL(url);
  const match = parsed.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
  return match ? `${parsed.origin}/dp/${match[1]}` : url;
}

export function cleanFlipkartUrl(url: string) {
  const normalized = rewriteFlipkartDlUrl(url);
  const parsed = new URL(normalized);
  const pid = parsed.searchParams.get("pid");
  const clean = new URL(`${parsed.origin}${parsed.pathname}`);
  if (pid) {
    clean.searchParams.set("pid", pid);
  }
  return clean.toString();
}