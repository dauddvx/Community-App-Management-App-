import type { ErrorRequestHandler, RequestHandler } from "express";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/api-error.js";

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "The requested resource was not found.",
      requestId: response.getHeader("X-Request-Id")
    }
  });
};

export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }

  const requestId = response.getHeader("X-Request-Id")?.toString();
  if (error instanceof ApiError) {
    response.status(error.statusCode).json({
      error: {
        code: error.code,
        message: error.message,
        requestId,
        ...(error.details ? { details: error.details } : {})
      }
    });
    return;
  }

  if (error instanceof Error && "type" in error) {
    if (error.type === "entity.parse.failed") {
      response.status(400).json({
        error: {
          code: "INVALID_JSON",
          message: "The request body contains malformed JSON.",
          requestId
        }
      });
      return;
    }
    if (error.type === "entity.too.large") {
      response.status(413).json({
        error: {
          code: "REQUEST_BODY_TOO_LARGE",
          message: "The request body exceeds the allowed size.",
          requestId
        }
      });
      return;
    }
  }

  logger.error("Unhandled API error", {
    requestId,
    errorName: error instanceof Error ? error.name : "UnknownError"
  });

  response.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred.",
      requestId
    }
  });
};
