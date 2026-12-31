import cron from "node-cron";
import { prisma } from "../config/prisma.js";
import { logger } from "../config/logger.js";
import { createMonthlyInvoicesForOrganization } from "./billing.service.js";

export function startBillingScheduler() {
  if (!prisma) return undefined;
  const database = prisma;
  return cron.schedule("*/10 * * * *", async () => {
    try {
      const organizations = await database.tenantDirectory.findMany({
        select: { organizationId: true }
      });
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
          logger.error("Scheduled billing job failed", {
            organizationId,
            errorName: error instanceof Error ? error.name : "UnknownError"
          });
        }
      }
    } catch (error) {
      logger.error("Unable to load organizations for scheduled billing", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
    }
  }, { timezone: "UTC" });
}
