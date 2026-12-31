import type { RequestHandler } from "express";
import { healthResponseSchema } from "@cmp/contracts";
import { getDatabaseReadiness } from "../services/health.service.js";

export const getHealth: RequestHandler = (_request, response) => {
  const health = healthResponseSchema.parse({
    status: "ok",
    service: "cmp-api",
    timestamp: new Date().toISOString()
  });

  response.status(200).json(health);
};

export const getReadiness: RequestHandler = async (_request, response) => {
  const database = await getDatabaseReadiness(
    response.getHeader("X-Request-Id")?.toString()
  );
  const isReady = database === "connected";

  response.status(isReady ? 200 : 503).json({
    status: isReady ? "ready" : "not_ready",
    checks: { database }
  });
};
