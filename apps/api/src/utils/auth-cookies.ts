import { parse, serialize } from "cookie";
import type { Response } from "express";
import { env } from "../config/env.js";
import { isNativeAppOrigin } from "../config/origins.js";

export const ACCESS_COOKIE = "cmp_access";
export const REFRESH_COOKIE = "cmp_refresh";

export function readAuthCookies(header: string | undefined): {
  accessToken?: string;
  refreshToken?: string;
} {
  if (!header) return {};
  const cookies = parse(header);
  return {
    accessToken: cookies[ACCESS_COOKIE],
    refreshToken: cookies[REFRESH_COOKIE]
  };
}

function cookieOptions(origin: string | undefined) {
  const native = isNativeAppOrigin(origin);
  return {
    httpOnly: true,
    secure: env.NODE_ENV === "production" || native,
    sameSite: native ? "none" as const : "strict" as const
  };
}

export function setAuthCookies(
  response: Response,
  accessToken: string,
  refreshToken: string,
  origin?: string
): void {
  response.appendHeader("Set-Cookie", serialize(ACCESS_COOKIE, accessToken, {
    ...cookieOptions(origin),
    path: "/api",
    maxAge: env.AUTH_ACCESS_TOKEN_TTL_SECONDS
  }));
  response.appendHeader("Set-Cookie", serialize(REFRESH_COOKIE, refreshToken, {
    ...cookieOptions(origin),
    path: "/api/auth",
    maxAge: env.AUTH_REFRESH_TOKEN_TTL_DAYS * 86400
  }));
}

export function clearAuthCookies(response: Response, origin?: string): void {
  response.appendHeader("Set-Cookie", serialize(ACCESS_COOKIE, "", {
    ...cookieOptions(origin),
    path: "/api",
    maxAge: 0
  }));
  response.appendHeader("Set-Cookie", serialize(REFRESH_COOKIE, "", {
    ...cookieOptions(origin),
    path: "/api/auth",
    maxAge: 0
  }));
}
