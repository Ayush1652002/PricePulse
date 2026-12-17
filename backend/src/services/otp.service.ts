import crypto from "crypto";
import prisma from "../config/prisma.js";

const OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MAX_RESENDS = 3;

function generateOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(otp: string): string {
  const secret = process.env.OTP_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET (or OTP_SECRET) must be set.");
  return crypto.createHmac("sha256", secret).update(otp).digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const first = Buffer.from(a);
  const second = Buffer.from(b);
  return first.length === second.length && crypto.timingSafeEqual(first, second);
}

function secondsLeft(sinceMs: number): number {
  return Math.ceil((RESEND_COOLDOWN_MS - sinceMs) / 1000);
}

// Shared helper to avoid duplicating cooldown & max-resend checks
function checkResendLimits(record: { lastResentAt: Date | null; createdAt: Date; resendCount: number }, now: number) {
  const lastSent = (record.lastResentAt ?? record.createdAt).getTime();
  if (now - lastSent < RESEND_COOLDOWN_MS) {
    return { allowed: false, message: `Please wait ${secondsLeft(now - lastSent)} seconds before requesting a new code.` };
  }
  if (record.resendCount >= MAX_RESENDS) {
    return { allowed: false, message: "Too many code requests. Please try again in a few minutes." };
  }
  return { allowed: true };
}

export async function sendOtpEmail(email: string, otp: string) {
  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": process.env.BREVO_API_KEY!,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      sender: {
        name: process.env.BREVO_FROM_NAME || "PricePulse",
        email: process.env.BREVO_FROM_EMAIL || "noreply@pricepulse.app",
      },
      to: [{ email }],
      subject: "Your PricePulse OTP Code",
      htmlContent: `
        <div style="font-family: sans-serif; max-width: 480px; margin: auto; padding: 24px; background: #0f172a; color: #f8fafc; border-radius: 12px;">
          <h2 style="color: #7c3aed; margin-bottom: 8px;">PricePulse</h2>
          <p style="color: #94a3b8;">Your verification code is:</p>
          <div style="font-size: 36px; font-weight: bold; letter-spacing: 8px; color: #7c3aed; margin: 16px 0;">
            ${otp}
          </div>
          <p style="color: #94a3b8; font-size: 14px;">This code expires in <strong>10 minutes</strong>. Do not share it with anyone.</p>
        </div>
      `,
    }),
  });

  if (!res.ok) {
    console.error("Brevo OTP email error:", await res.text());
    throw new Error("Failed to send OTP email.");
  }
}

export async function createOtpVerification(
  email: string,
  hashedPassword: string
): Promise<{ success: true; otp: string } | { success: false; message: string }> {
  const existing = await prisma.otpVerification.findUnique({ where: { email } });
  const now = Date.now();
  const stillPending = existing !== null && existing.expiresAt.getTime() > now;

  if (stillPending) {
    const limitCheck = checkResendLimits(existing, now);
    if (!limitCheck.allowed) return { success: false, message: limitCheck.message! };
  }

  const otp = generateOtp();
  await prisma.otpVerification.upsert({
    where: { email },
    create: {
      email,
      hashedOtp: hashOtp(otp),
      hashedPassword,
      expiresAt: new Date(now + OTP_EXPIRY_MS),
      attempts: 0,
      resendCount: 0,
      lastResentAt: new Date(now),
    },
    update: {
      hashedOtp: hashOtp(otp),
      hashedPassword,
      expiresAt: new Date(now + OTP_EXPIRY_MS),
      attempts: 0,
      resendCount: stillPending ? { increment: 1 } : 0,
      lastResentAt: new Date(now),
    },
  });

  return { success: true, otp };
}

export async function verifyOtp(
  email: string,
  otp: string
): Promise<{ success: boolean; message: string; hashedPassword?: string }> {
  const record = await prisma.otpVerification.findUnique({ where: { email } });
  if (!record) return { success: false, message: "No OTP found for this email. Please register again." };

  if (new Date() > record.expiresAt) {
    await prisma.otpVerification.delete({ where: { email } });
    return { success: false, message: "OTP has expired. Please register again." };
  }

  const counted = await prisma.otpVerification.updateMany({
    where: { email, attempts: { lt: MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count === 0) {
    return { success: false, message: "Too many incorrect attempts. Please wait for a new code or try again later." };
  }

  if (!sameHash(hashOtp(otp), record.hashedOtp)) {
    const remaining = Math.max(MAX_ATTEMPTS - record.attempts - 1, 0);
    return { success: false, message: `Incorrect OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.` };
  }

  await prisma.otpVerification.delete({ where: { email } });
  return { success: true, message: "OTP verified.", hashedPassword: record.hashedPassword };
}

export async function resendOtp(
  email: string
): Promise<{ success: boolean; message: string; otp?: string }> {
  const record = await prisma.otpVerification.findUnique({ where: { email } });
  if (!record) return { success: false, message: "No pending registration found. Please register again." };

  if (new Date() > record.expiresAt) {
    await prisma.otpVerification.delete({ where: { email } });
    return { success: false, message: "OTP session expired. Please register again." };
  }

  const limitCheck = checkResendLimits(record, Date.now());
  if (!limitCheck.allowed) return { success: false, message: limitCheck.message! };

  const otp = generateOtp();
  await prisma.otpVerification.update({
    where: { email },
    data: {
      hashedOtp: hashOtp(otp),
      expiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
      attempts: 0,
      resendCount: { increment: 1 },
      lastResentAt: new Date(),
    },
  });

  return { success: true, message: "OTP resent.", otp };
}