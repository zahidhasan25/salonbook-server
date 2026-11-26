import mongoose from "mongoose";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { jwt } from "better-auth/plugins";
import { createAuthMiddleware, APIError } from "better-auth/api";
import { connectDB } from "../config/db.js";

/** Password rule (not built into Better Auth): min 6 chars, 1 upper, 1 lower. */
export function validatePassword(password) {
  if (!password || password.length < 6) return "Password must be at least 6 characters";
  if (!/[A-Z]/.test(password)) return "Password must contain at least one uppercase letter";
  if (!/[a-z]/.test(password)) return "Password must contain at least one lowercase letter";
  return null;
}

let authInstance = null;

/**
 * Lazily create the Better Auth instance AFTER MongoDB is connected,
 * because the mongodb adapter needs mongoose.connection.db.
 * Safe to call repeatedly — the instance is cached.
 */
export async function getAuth() {
  if (authInstance) return authInstance;
  await connectDB();
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB is not connected — cannot initialise Better Auth");
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set in server/.env");

  const googleId = process.env.GOOGLE_CLIENT_ID;
  const googleSecret = process.env.GOOGLE_CLIENT_SECRET;

  const baseURL = process.env.CLIENT_URL || process.env.BASE_URL || "http://localhost:5000";
  const isHttps = baseURL.startsWith("https://");

  authInstance = betterAuth({
    secret,
    baseURL,
    trustedOrigins: [process.env.CLIENT_URL || "http://localhost:3000"],
    account: { skipStateCookieCheck: true },
    advanced: {
      ...(isHttps ? { defaultCookieAttributes: { sameSite: "none", secure: true } } : {}),
    },
    database: mongodbAdapter(db),
    plugins: [jwt()],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 6,
      requireEmailVerification: false,
    },
    ...(googleId && googleSecret
      ? { socialProviders: { google: { clientId: googleId, clientSecret: googleSecret } } }
      : {}),
    user: {
      additionalFields: {
        role: { type: "string", defaultValue: "customer", input: false },
        isBlocked: { type: "boolean", defaultValue: false, input: false },
        phone: { type: "string", required: false },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh once a day
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          const err = validatePassword(ctx.body?.password);
          if (err) throw new APIError("BAD_REQUEST", { message: err });
        }
      }),
    },
  });
  return authInstance;
}

export async function initAuth() {
  return getAuth();
}