import cron from "node-cron";
import { prisma } from "../config/prisma.js";
import { logger } from "../config/logger.js";
import { createMonthlyInvoicesForOrganization } from "./billing.service.js";

export async function runScheduledBilling(): Promise<void> {
  if (!prisma) throw new Error("DATABASE_URL is required to run scheduled billing.");
  const organizations = await prisma.tenantDirectory.findMany({
    select: { organizationId: true }
  });
  const failedOrganizations: string[] = [];
  for (const { organizationId } of organizations) {
    try {
      const result = await createMonthlyInvoicesForOrganization(organizationId);
      if ("created" in result && result.created && result.created > 0) {
        logger.info("Scheduled monthly invoices generated", {
          organizationId,
          created: result.created
        });
      }
    } catch (error) {
      failedOrganizations.push(organizationId);
      logger.error("Scheduled billing job failed", {
        organizationId,
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
    }
  }
  if (failedOrganizations.length > 0) {
    throw new Error(`Scheduled billing failed for ${failedOrganizations.length} organization(s).`);
  }
}

export function startBillingScheduler() {
  if (!prisma) return undefined;
  return cron.schedule("*/10 * * * *", async () => {
    try {
      await runScheduledBilling();
    } catch (error) {
      logger.error("Unable to complete scheduled billing", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
    }
  }, { timezone: "UTC" });
}
