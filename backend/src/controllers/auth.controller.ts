import { Request, Response } from "express";
import bcrypt from "bcrypt";
import { z } from "zod";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import prisma from "../config/prisma.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import {
  createOtpVerification,
  verifyOtp as verifyOtpService,
  resendOtp as resendOtpService,
  sendOtpEmail,
} from "../services/otp.service.js";

const registerSchema = z.object({ email: z.string().email(), password: z.string().min(6).max(72) });
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
const verifyOtpSchema = z.object({ email: z.string().email(), otp: z.string().trim().regex(/^\d{6}$/) });
const resendOtpSchema = z.object({ email: z.string().email() });

const AUTH_EXPIRY_DAYS = Math.max(1, Number(process.env.AUTH_SESSION_EXPIRY_DAYS) || 30);
const COOKIE_MAX_AGE_MS = AUTH_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
const JWT_EXPIRES_IN = `${AUTH_EXPIRY_DAYS}d`;
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const getCookieOptions = () => {
  const isProduction = process.env.NODE_ENV === "production";
  return { httpOnly: true, secure: isProduction, sameSite: (isProduction ? "none" : "lax") as "none" | "lax" };
};

const signToken = (user: { id: string; email: string }) =>
  jwt.sign({ userId: user.id, email: user.email }, process.env.JWT_SECRET!, {
    expiresIn: JWT_EXPIRES_IN as any,
    algorithm: "HS256",
  });

const setAuthCookie = (res: Response, token: string) =>
  res.cookie("token", token, { ...getCookieOptions(), maxAge: COOKIE_MAX_AGE_MS });

export const registerUser = asyncHandler(async (req: Request, res: Response) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid input.", errors: parsed.error.issues });

  const { email, password } = parsed.data;
  if (await prisma.user.findUnique({ where: { email } })) {
    return res.status(409).json({ message: "User already exists." });
  }

  const created = await createOtpVerification(email, await bcrypt.hash(password, 10));
  if (!created.success) return res.status(429).json({ message: created.message });

  await sendOtpEmail(email, created.otp);
  return res.status(200).json({ message: "OTP sent to your email. Please verify to complete registration." });
});

export const verifyOtp = asyncHandler(async (req: Request, res: Response) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Email and a 6-digit OTP are required." });

  const { email, otp } = parsed.data;
  const result = await verifyOtpService(email, otp);
  if (!result.success || !result.hashedPassword) return res.status(400).json({ message: result.message });

  try {
    const user = await prisma.user.create({
      data: { email, password: result.hashedPassword, displayName: email.split("@")[0] },
    });
    setAuthCookie(res, signToken(user));
    return res.status(201).json({
      message: "Account verified and created successfully.",
      user: { id: user.id, email: user.email, displayName: user.displayName, avatarUrl: user.avatarUrl },
    });
  } catch (error: any) {
    if (error?.code === "P2002") return res.status(409).json({ message: "User already exists." });
    throw error;
  }
});

export const resendOtp = asyncHandler(async (req: Request, res: Response) => {
  const parsed = resendOtpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Email is required." });

  const result = await resendOtpService(parsed.data.email);
  if (!result.success) return res.status(429).json({ message: result.message });

  await sendOtpEmail(parsed.data.email, result.otp!);
  return res.status(200).json({ message: "OTP resent to your email." });
});

export const loginUser = asyncHandler(async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Invalid input.", errors: parsed.error.issues });

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user || !user.password || !(await bcrypt.compare(parsed.data.password, user.password))) {
    return res.status(401).json({ message: "Invalid email or password." });
  }

  setAuthCookie(res, signToken(user));
  return res.status(200).json({ message: "Login successful." });
});

export const googleLogin = asyncHandler(async (req: Request, res: Response) => {
  const { credential } = req.body;
  if (!credential) return res.status(400).json({ message: "Google credential missing." });

  const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: process.env.GOOGLE_CLIENT_ID });
  const payload = ticket.getPayload();
  if (!payload?.email || !payload.sub) return res.status(401).json({ message: "Invalid Google account." });
  if (payload.email_verified !== true) return res.status(401).json({ message: "Your Google email is not verified." });

  let user = await prisma.user.findUnique({ where: { email: payload.email } });
  user = !user
    ? await prisma.user.create({
        data: {
          email: payload.email,
          password: "",
          googleId: payload.sub,
          displayName: payload.name ?? payload.email.split("@")[0],
          avatarUrl: payload.picture ?? null,
        },
      })
    : await prisma.user.update({
        where: { id: user.id },
        data: {
          googleId: user.googleId ?? payload.sub,
          displayName: payload.name ?? user.displayName,
          avatarUrl: payload.picture ?? user.avatarUrl,
        },
      });

  setAuthCookie(res, signToken(user));
  return res.status(200).json({
    message: "Google login successful.",
    user: { id: user.id, email: user.email, displayName: user.displayName, avatarUrl: user.avatarUrl },
  });
});

export function logoutUser(_req: Request, res: Response) {
  res.clearCookie("token", getCookieOptions());
  return res.status(200).json({ message: "Logout successful." });
}

export const getProfile = asyncHandler(async (req: Request, res: Response) => {
  const userId = (req as any).user.userId as string;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, displayName: true, avatarUrl: true, createdAt: true },
  });
  if (!user) return res.status(404).json({ message: "User not found." });
  return res.status(200).json({ user });
});