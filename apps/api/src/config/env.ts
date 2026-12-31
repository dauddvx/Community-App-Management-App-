import { config } from "dotenv";
import { z } from "zod";

const inheritedEnvironment = new Map(Object.entries(process.env));
config();
if (process.env.CMP_API_ENV_FILE) {
  const privateEnv = config({ path: process.env.CMP_API_ENV_FILE, override: true });
  if (privateEnv.error) {
    throw new Error(`Unable to load CMP_API_ENV_FILE: ${privateEnv.error.message}`);
  }
  for (const [key, value] of inheritedEnvironment) {
    process.env[key] = value;
  }
}

const isProduction = process.env.NODE_ENV === "production";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  WEB_ORIGIN: z.string().default(isProduction ? "" : "http://localhost:5173"),
  DATABASE_URL: z.string().url().optional(),
  COMPLAINT_STORAGE_DIR: z.string().trim().min(1).optional(),
  COMPLAINT_MAX_IMAGE_BYTES: z.coerce.number().int().min(1024 * 1024).max(20 * 1024 * 1024).default(5 * 1024 * 1024),
  BILLING_STORAGE_DIR: z.string().trim().min(1).optional(),
  BILLING_MAX_ATTACHMENT_BYTES: z.coerce.number().int().min(1024 * 1024).max(25 * 1024 * 1024).default(10 * 1024 * 1024),
  AUTH_ACCESS_TOKEN_SECRET: z.string().min(32).refine((value) => !value.startsWith("REPLACE_WITH_")),
  AUTH_REFRESH_TOKEN_SECRET: z.string().min(32).refine((value) => !value.startsWith("REPLACE_WITH_")),
  AUTH_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
  AUTH_REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  SMTP_HOST: z.string().trim().min(1).optional(),
  SMTP_PORT: z.preprocess(
    (value) => (value === "" || value === undefined ? undefined : value),
    z.coerce.number().int().min(1).max(65535).optional()
  ),
  SMTP_USER: z.string().trim().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM: z.string().email().optional()
}).superRefine((config, context) => {
  const origins = config.WEB_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean);
  if (origins.length === 0) {
    context.addIssue({
      code: "custom",
      path: ["WEB_ORIGIN"],
      message: "At least one web origin must be configured."
    });
  }
  for (const origin of origins) {
    try {
      const parsed = new URL(origin);
      if (
        !["http:", "https:", "capacitor:"].includes(parsed.protocol) ||
        !parsed.hostname ||
        parsed.username ||
        parsed.password ||
        (parsed.pathname !== "/" && parsed.pathname !== "") ||
        parsed.search ||
        parsed.hash ||
        (parsed.protocol === "capacitor:" && parsed.hostname !== "localhost")
      ) {
        throw new Error("Invalid origin");
      }
    } catch {
      context.addIssue({
        code: "custom",
        path: ["WEB_ORIGIN"],
        message: "WEB_ORIGIN must contain only comma-separated origins without paths or credentials."
      });
      break;
    }
  }
  if (config.DATABASE_URL && !["postgres:", "postgresql:"].includes(new URL(config.DATABASE_URL).protocol)) {
    context.addIssue({
      code: "custom",
      path: ["DATABASE_URL"],
      message: "DATABASE_URL must use PostgreSQL."
    });
  }
  if (config.NODE_ENV === "production") {
    if (!config.DATABASE_URL) {
      context.addIssue({
        code: "custom",
        path: ["DATABASE_URL"],
        message: "DATABASE_URL is required in production."
      });
    }
    if (!process.env.WEB_ORIGIN?.trim()) {
      context.addIssue({
        code: "custom",
        path: ["WEB_ORIGIN"],
        message: "WEB_ORIGIN is required in production."
      });
    }
  }

  const smtpConfigured = Boolean(config.SMTP_HOST || config.SMTP_PORT || config.SMTP_USER || config.SMTP_PASSWORD || config.SMTP_FROM);
  if (smtpConfigured && (!config.SMTP_HOST || !config.SMTP_PORT || !config.SMTP_FROM)) {
    context.addIssue({
      code: "custom",
      message: "SMTP_HOST, SMTP_PORT, and SMTP_FROM must be configured together."
    });
  }
  if (Boolean(config.SMTP_USER) !== Boolean(config.SMTP_PASSWORD)) {
    context.addIssue({
      code: "custom",
      message: "SMTP_USER and SMTP_PASSWORD must be configured together."
    });
  }
});

const result = envSchema.safeParse(process.env);

if (!result.success) {
  const invalidVariables = [...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? "environment")))];
  throw new Error(`Invalid environment configuration for: ${invalidVariables.join(", ")}.`);
}

delete process.env.MIGRATION_DATABASE_URL;

export const env = result.data;
