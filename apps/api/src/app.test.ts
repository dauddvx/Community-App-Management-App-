import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "./app.js";
import { withOrganizationTransaction } from "./config/prisma.js";

describe("API foundation", () => {
  it("rejects an invalid organization scope before opening a database transaction", async () => {
    await expect(
      withOrganizationTransaction("invalid", async () => "unreachable")
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "INVALID_ORGANIZATION_CONTEXT"
    });
  });

  it("returns a validated health response", async () => {
    const response = await request(app).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "ok",
      service: "cmp-api"
    });
    expect(response.headers["x-request-id"]).toBeDefined();
    expect(Number.isNaN(Date.parse(response.body.timestamp))).toBe(false);
  });

  it("returns a consistent not-found response", async () => {
    const response = await request(app).get("/api/does-not-exist");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("reports malformed JSON as a client error with a request ID", async () => {
    const response = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send('{"organizationSlug":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_JSON");
    expect(response.headers["x-request-id"]).toBeDefined();
  });

  it("rejects oversized JSON bodies without returning an internal server error", async () => {
    const response = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ payload: "x".repeat(1024 * 1024) }));

    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe("REQUEST_BODY_TOO_LARGE");
  });
});
