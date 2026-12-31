import { env } from "./env.js";

const nativeOrigins = new Set(["https://localhost", "capacitor://localhost"]);
const configuredWebOrigins = new Set(
  env.WEB_ORIGIN.split(",").map((origin) => normalizeOrigin(origin.trim()))
);

function normalizeOrigin(origin: string): string {
  const parsed = new URL(origin);
  return parsed.origin === "null"
    ? `${parsed.protocol}//${parsed.host}`
    : parsed.origin;
}

export function getPrimaryWebOrigin(): string {
  const primary = env.WEB_ORIGIN.split(",").map((origin) => origin.trim()).find(Boolean);
  if (!primary) {
    throw new Error("WEB_ORIGIN must contain at least one configured origin.");
  }
  return normalizeOrigin(primary);
}

export function isTrustedAppOrigin(origin: string | undefined): boolean {
  return origin !== undefined && (
    configuredWebOrigins.has(origin) ||
    nativeOrigins.has(origin)
  );
}

export function isNativeAppOrigin(origin: string | undefined): boolean {
  return origin !== undefined && nativeOrigins.has(origin);
}
