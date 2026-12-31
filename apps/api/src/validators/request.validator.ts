import type { RequestHandler } from "express";
import { z } from "zod";
import { ApiError } from "../utils/api-error.js";

export function validateRequest(schema: z.ZodType): RequestHandler {
  return (request, response, next) => {
    const result = schema.safeParse({
      body: request.body,
      params: request.params,
      query: request.query
    });

    if (!result.success) {
      next(new ApiError(
        400,
        "VALIDATION_ERROR",
        "Request validation failed.",
        result.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message
        }))
      ));
      return;
    }

    response.locals.validatedRequest = result.data;
    next();
  };
}
