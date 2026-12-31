import { createHash, randomBytes, randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { env } from "../config/env.js";
import { ApiError } from "./api-error.js";

const accessKey = new TextEncoder().encode(env.AUTH_ACCESS_TOKEN_SECRET);
const refreshKey = new TextEncoder().encode(env.AUTH_REFRESH_TOKEN_SECRET);
const uuidSchema = z.string().uuid();

export interface AccessClaims {
  userId: string;
  organizationId: string;
  authVersion: number;
  familyId: string;
}

export type RefreshClaims = AccessClaims;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function createAccessToken(
  userId: string,
  organizationId: string,
  authVersion: number,
  familyId: string
): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000);
  return new SignJWT({ org: organizationId, authVersion, familyId, tokenType: "access" })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer("cmp-api")
    .setAudience("cmp")
    .setSubject(userId)
    .setIssuedAt(issuedAt)
    .setJti(randomUUID())
    .setExpirationTime(issuedAt + env.AUTH_ACCESS_TOKEN_TTL_SECONDS)
    .sign(accessKey);
}

export async function createRefreshToken(
  userId: string,
  organizationId: string,
  familyId: string,
  authVersion: number
): Promise<{ token: string; expiresAt: Date }> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = new Date((issuedAt + env.AUTH_REFRESH_TOKEN_TTL_DAYS * 86400) * 1000);
  const token = await new SignJWT({
    org: organizationId,
    familyId,
    authVersion,
    tokenType: "refresh"
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer("cmp-api")
    .setAudience("cmp")
    .setSubject(userId)
    .setIssuedAt(issuedAt)
    .setJti(randomUUID())
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(refreshKey);

  return { token, expiresAt };
}

async function verifyToken(token: string, purpose: "access" | "refresh"): Promise<RefreshClaims> {
  try {
    const key = purpose === "access" ? accessKey : refreshKey;
    const { payload } = await jwtVerify(token, key, {
      algorithms: ["HS256"],
      issuer: "cmp-api",
      audience: "cmp"
    });
    const userId = uuidSchema.safeParse(payload.sub);
    const organizationId = uuidSchema.safeParse(payload.org);
    const familyId = uuidSchema.safeParse(payload.familyId);
    const authVersion = z.number().int().nonnegative().safeParse(payload.authVersion);

    if (
      !userId.success ||
      !organizationId.success ||
      !authVersion.success ||
      !familyId.success ||
      payload.tokenType !== purpose
    ) {
      throw new Error("Invalid token claims.");
    }

    return {
      userId: userId.data,
      organizationId: organizationId.data,
      authVersion: authVersion.data,
      familyId: familyId.data
    };
  } catch {
    throw new ApiError(401, "INVALID_AUTHENTICATION", "Authentication is required.");
  }
}

export async function verifyAccessToken(token: string): Promise<AccessClaims> {
  const claims = await verifyToken(token, "access");
  return {
    userId: claims.userId,
    organizationId: claims.organizationId,
    authVersion: claims.authVersion,
    familyId: claims.familyId
  };
}

export async function verifyRefreshToken(token: string): Promise<RefreshClaims> {
  return verifyToken(token, "refresh");
}
