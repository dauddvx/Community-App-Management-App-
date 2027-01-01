import nodemailer from "nodemailer";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/api-error.js";

const transport = env.SMTP_HOST && env.SMTP_PORT && env.SMTP_FROM
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      requireTLS: env.SMTP_PORT !== 465,
      disableFileAccess: true,
      disableUrlAccess: true,
      ...(env.SMTP_USER && env.SMTP_PASSWORD
        ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }
        : {})
    })
  : undefined;

interface SmtpSendResult {
  messageId: string;
  accepted: Array<string | { address: string }>;
  rejected: Array<string | { address: string }>;
  pending?: Array<string | { address: string }>;
  response: string;
}

export function isEmailConfigured(): boolean {
  return Boolean(transport && env.SMTP_FROM);
}

export function ensureEmailConfigured(): void {
  if (!isEmailConfigured()) {
    throw new ApiError(503, "EMAIL_DELIVERY_NOT_CONFIGURED", "Email delivery is not configured.");
  }
}

function emailAddress(value: string | { address: string }): string {
  return (typeof value === "string" ? value : value.address).toLowerCase();
}

export async function sendActionEmail(
  recipient: string,
  purpose: "activate your account" | "reset your password" | "verify your email address",
  actionUrl: string,
  invitation?: {
    employeeName: string;
    role: string;
    organizationName: string;
    expiresAt: Date;
  }
): Promise<void> {
  const mailTransport = transport;
  const from = env.SMTP_FROM;
  if (!mailTransport || !from) {
    throw new ApiError(503, "EMAIL_DELIVERY_NOT_CONFIGURED", "Email delivery is not configured.");
  }
  const subject = invitation
    ? `You Are Invited to ${invitation.organizationName} - Community Maintenance Portal`
    : purpose === "activate your account"
      ? "Activate your CMP account"
      : purpose === "reset your password"
        ? "Reset your CMP password"
        : "Verify your new email address - Community Maintenance Portal";
  const text = invitation
    ? [
        `Dear ${invitation.employeeName},`,
        "",
        `You have been invited to join ${invitation.organizationName} as a ${invitation.role}.`,
        "",
        `Set up your account using this secure invitation link: ${actionUrl}`,
        `This invitation expires at ${invitation.expiresAt.toISOString()} (UTC).`,
        "",
        "Open the link, verify your email address, and create your password to activate your account.",
        "If you were not expecting this invitation, you can ignore this email."
      ].join("\n")
    : `Use this link to ${purpose}: ${actionUrl}\n\nIf you did not request this, you can ignore this email.`;
  let result: SmtpSendResult;
  try {
    result = await mailTransport.sendMail({
      from,
      to: recipient,
      subject,
      text
    });
  } catch (error) {
    logger.error("Authentication email delivery failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
      ...(typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
        ? { errorCode: error.code }
        : {}),
      ...(typeof error === "object" && error !== null && "responseCode" in error &&
        typeof error.responseCode === "number"
        ? { smtpResponseCode: error.responseCode }
        : {})
    });
    throw new ApiError(503, "EMAIL_DELIVERY_FAILED", "The requested email could not be delivered.");
  }

  const recipientAccepted = result.accepted.some((address) => emailAddress(address) === recipient.toLowerCase());
  const smtpResponseCode = /^\s*(\d{3})/.exec(result.response)?.[1];
  const deliveryFields = {
    messageId: result.messageId,
    ...(smtpResponseCode ? { smtpResponseCode } : {}),
    acceptedRecipientCount: result.accepted.length,
    rejectedRecipientCount: result.rejected.length,
    pendingRecipientCount: result.pending?.length ?? 0
  };
  if (!recipientAccepted) {
    logger.error("SMTP did not accept authentication email recipient", deliveryFields);
    throw new ApiError(503, "EMAIL_DELIVERY_FAILED", "The requested email could not be delivered.");
  }
  logger.info("SMTP accepted authentication email", deliveryFields);
}

export async function sendInvoiceEmail(input: {
  recipient: string;
  clientName: string;
  billingPeriod: string;
  invoiceNumber: string;
  complaintReference: string | null;
  propertyNames: string[];
  subtotal: string;
  taxAmount: string;
  additionalCharges: string;
  discount: string;
  total: string;
  dueDate: string;
  currency: string;
  pdf: Buffer;
}): Promise<void> {
  const mailTransport = transport;
  const from = env.SMTP_FROM;
  if (!mailTransport || !from) {
    throw new ApiError(503, "EMAIL_DELIVERY_NOT_CONFIGURED", "Email delivery is not configured.");
  }
  const money = (amount: string) => `${input.currency} ${Number(amount).toFixed(2)}`;
  const properties = input.propertyNames.length > 0 ? input.propertyNames.join(", ") : "Not specified";
  const text = [
    `Dear ${input.clientName},`,
    "",
    `Your maintenance invoice for ${input.billingPeriod} has been generated.`,
    "",
    `Invoice Number: ${input.invoiceNumber}`,
    ...(input.complaintReference ? [`Complaint Reference: ${input.complaintReference}`] : []),
    `Property: ${properties}`,
    `Total Maintenance Charges: ${money(input.subtotal)}`,
    `Tax: ${money(input.taxAmount)}`,
    `Additional Charges: ${money(input.additionalCharges)}`,
    `Discount: ${money(input.discount)}`,
    `Total Payable: ${money(input.total)}`,
    `Due Date: ${input.dueDate}`,
    "",
    "Please log in to your Community Maintenance Portal account to view and download your complete invoice."
  ].join("\n");
  try {
    await mailTransport.sendMail({
      from,
      to: input.recipient,
      subject: "Your Maintenance Invoice - Community Maintenance Portal",
      text,
      attachments: [{
        filename: `${input.invoiceNumber}.pdf`,
        content: input.pdf,
        contentType: "application/pdf"
      }]
    });
  } catch (error) {
    logger.error("Invoice email delivery failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    throw new ApiError(503, "EMAIL_DELIVERY_FAILED", "The invoice email could not be delivered.");
  }
}
