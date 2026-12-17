import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export function authenticateToken(
  req: Request,
  res: Response,
  next: NextFunction
) {
   const token = req.cookies.token; // Grab the token from cookies instead of headers

if (!token) {
  return res.status(401).json({
    message: "Access token missing.",
  });
}

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET!, { // match token with JWT_SECRET 
      algorithms: ["HS256"],
    });
   // docoded = stores user info like user id
    (req as any).user = decoded; // Attach user info to req obj for downstream middleware and route handlers

    next();
  } catch {
    return res.status(401).json({
      message: "Invalid or expired token.",
    });
  }
}