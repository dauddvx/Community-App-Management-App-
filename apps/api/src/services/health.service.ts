import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { prisma } from "../config/prisma.js";
import { pingDatabase } from "../repositories/health.repository.js";

export type DatabaseReadiness = "connected" | "unavailable" | "not_configured";

export async function getDatabaseReadiness(requestId?: string): Promise<DatabaseReadiness> {
  if (!env.DATABASE_URL || !prisma) {
    return "not_configured";
  }

  try {
    await pingDatabase(prisma);
    return "connected";
  } catch (error) {
    logger.error("Database readiness check failed", {
      requestId,
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    return "unavailable";
  }
}
