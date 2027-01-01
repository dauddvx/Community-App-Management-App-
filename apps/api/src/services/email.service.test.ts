import { beforeEach, describe, expect, it, vi } from "vitest";

const mailMocks = vi.hoisted(() => ({
  sendMail: vi.fn(),
  info: vi.fn(),
  error: vi.fn()
}));

vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({ sendMail: mailMocks.sendMail })
  }
}));

vi.mock("../config/env.js", () => ({
  env: {
    SMTP_HOST: "smtp.example.test",
    SMTP_PORT: 587,
    SMTP_FROM: "portal@example.test",
    SMTP_USER: "smtp-user",
    SMTP_PASSWORD: "test-password"
  }
}));

vi.mock("../config/logger.js", () => ({
  logger: { info: mailMocks.info, error: mailMocks.error, warn: vi.fn() }
}));

import { ApiError } from "../utils/api-error.js";
import { sendActionEmail } from "./email.service.js";

describe("sendActionEmail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports success only when SMTP accepted the requested recipient", async () => {
    mailMocks.sendMail.mockResolvedValue({
      messageId: "<message-123@example.test>",
      accepted: ["employee@example.test"],
      rejected: [],
      pending: [],
      response: "250 2.0.0 queued"
    });

    await expect(sendActionEmail(
      "employee@example.test",
      "activate your account",
      "https://portal.example.test/activate#token"
    )).resolves.toBeUndefined();

    expect(mailMocks.sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: "employee@example.test",
      from: "portal@example.test"
    }));
    expect(mailMocks.info).toHaveBeenCalledWith("SMTP accepted authentication email", {
      messageId: "<message-123@example.test>",
      smtpResponseCode: "250",
      acceptedRecipientCount: 1,
      rejectedRecipientCount: 0,
      pendingRecipientCount: 0
    });
  });

  it("returns a delivery error when SMTP resolves without accepting the recipient", async () => {
    mailMocks.sendMail.mockResolvedValue({
      messageId: "<message-456@example.test>",
      accepted: [],
      rejected: ["employee@example.test"],
      pending: [],
      response: "550 5.1.1 recipient rejected"
    });

    await expect(sendActionEmail(
      "employee@example.test",
      "activate your account",
      "https://portal.example.test/activate#token"
    )).rejects.toMatchObject<ApiError>({
      statusCode: 503,
      code: "EMAIL_DELIVERY_FAILED"
    });

    expect(mailMocks.error).toHaveBeenCalledWith("SMTP did not accept authentication email recipient", {
      messageId: "<message-456@example.test>",
      smtpResponseCode: "550",
      acceptedRecipientCount: 0,
      rejectedRecipientCount: 1,
      pendingRecipientCount: 0
    });
  });

  it("returns a delivery error and logs only safe SMTP diagnostics when sending throws", async () => {
    mailMocks.sendMail.mockRejectedValue(Object.assign(new Error("sensitive SMTP details"), {
      code: "ECONNECTION",
      responseCode: 554
    }));

    await expect(sendActionEmail(
      "employee@example.test",
      "activate your account",
      "https://portal.example.test/activate#token"
    )).rejects.toMatchObject({
      statusCode: 503,
      code: "EMAIL_DELIVERY_FAILED"
    });

    expect(mailMocks.error).toHaveBeenCalledWith("Authentication email delivery failed", {
      errorName: "Error",
      errorCode: "ECONNECTION",
      smtpResponseCode: 554
    });
  });
});
