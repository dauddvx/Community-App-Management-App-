import { env } from "./env.js";

const nativeOrigins = new Set(["https://localhost", "capacitor://localhost"]);

export function isTrustedAppOrigin(origin: string | undefined): boolean {
  return origin !== undefined && (
    origin === new URL(env.WEB_ORIGIN).origin ||
    nativeOrigins.has(origin)
  );
}

export function isNativeAppOrigin(origin: string | undefined): boolean {
  return origin !== undefined && nativeOrigins.has(origin);
}
