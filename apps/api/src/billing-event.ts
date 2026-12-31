import type { Handler, ScheduledEvent } from "aws-lambda";
import { logger } from "./config/logger.js";
import { runScheduledBilling } from "./services/billing-scheduler.service.js";

export const handler: Handler<ScheduledEvent, void> = async () => {
  try {
    await runScheduledBilling();
  } catch (error) {
    logger.error("Scheduled billing invocation failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    throw error;
  }
};
