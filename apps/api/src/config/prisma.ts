import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import type { Prisma } from "../generated/prisma/client.js";
import { env } from "./env.js";
import { logger } from "./logger.js";
import { ApiError } from "../utils/api-error.js";
import { z } from "zod";

export const prisma = env.DATABASE_URL
  ? new PrismaClient({
      adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
      log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"]
    })
  : undefined;

logger.info("Prisma client configuration loaded", {
  environment: env.NODE_ENV,
  databaseConfigured: Boolean(prisma)
});

export async function withOrganizationTransaction<T>(
  organizationId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  const parsedOrganizationId = z.string().uuid().safeParse(organizationId);
  if (!parsedOrganizationId.success) {
    throw new ApiError(400, "INVALID_ORGANIZATION_CONTEXT", "Organization context is invalid.");
  }
  if (!prisma) {
    throw new ApiError(503, "DATABASE_NOT_CONFIGURED", "Database is not configured.");
  }

  return prisma.$transaction(async (transaction) => {
    await transaction.$queryRaw`
      SELECT set_config('app.current_organization_id', ${parsedOrganizationId.data}, true)
    `;
    return operation(transaction);
  });
}
