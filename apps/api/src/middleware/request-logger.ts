import type { RequestHandler } from "express";
import { logger } from "../config/logger.js";

export const requestLoggerMiddleware: RequestHandler = (request, response, next) => {
  const startedAt = Date.now();

  response.on("finish", () => {
    logger.info("HTTP request completed", {
      requestId: response.getHeader("X-Request-Id")?.toString(),
      method: request.method,
      path: request.path,
      statusCode: response.statusCode,
      durationMs: Date.now() - startedAt
    });
  });

  next();
};
