import { app } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { prisma } from "./config/prisma.js";
import { startBillingScheduler } from "./services/billing-scheduler.service.js";

const billingScheduler = startBillingScheduler();

const server = app.listen(env.PORT, "0.0.0.0", () => {
  logger.info("CMP API listening", { port: env.PORT });
});

server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 5_000;
server.setTimeout(35_000, (socket) => socket.destroy());

server.on("error", (error: Error) => {
  logger.error("CMP API server error", { errorName: error.name });
  process.exitCode = 1;
});

let shuttingDown = false;

const shutdown = (signal: string): void => {
  if (shuttingDown) {
    server.closeAllConnections();
    return;
  }
  shuttingDown = true;
  billingScheduler?.stop();
  logger.info("CMP API shutdown requested", { signal });
  const shutdownTimeout = setTimeout(() => {
    logger.warn("CMP API shutdown timed out; closing remaining connections");
    server.closeAllConnections();
  }, 10_000);
  shutdownTimeout.unref();
  server.closeIdleConnections();
  server.close((error) => {
    clearTimeout(shutdownTimeout);
    if (error) {
      logger.error("CMP API shutdown failed", { errorName: error.name });
      process.exitCode = 1;
    }

    if (prisma) {
      void prisma.$disconnect().catch((disconnectError: unknown) => {
        logger.error("Prisma disconnect failed", {
          errorName: disconnectError instanceof Error ? disconnectError.name : "UnknownError"
        });
        process.exitCode = 1;
      });
    }
  });
};

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (reason: unknown) => {
  logger.error("Unhandled promise rejection", {
    errorName: reason instanceof Error ? reason.name : "UnknownError"
  });
  process.exitCode = 1;
  shutdown("unhandledRejection");
});
process.on("uncaughtException", (error: Error) => {
  logger.error("Uncaught exception; shutting down", { errorName: error.name });
  process.exitCode = 1;
  shutdown("uncaughtException");
});
