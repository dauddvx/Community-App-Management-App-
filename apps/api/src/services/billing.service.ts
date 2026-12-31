import { randomUUID } from "node:crypto";
import {
  AssignmentStatus,
  ComplaintStatus,
  InvoiceChargeType,
  InvoiceAdjustmentType,
  InvoiceEmailStatus,
  InvoiceSource,
  InvoiceStatus,
  InvoiceVerificationEvent,
  NotificationType,
  RoleCode,
  UserStatus,
  ViolationFineStatus
} from "../generated/prisma/client.js";
import type { Prisma } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import { ApiError } from "../utils/api-error.js";
import type {
  ComplaintBillInput,
  ComplaintBillUpdateInput,
  CreateServiceInput,
  InvoiceListQuery,
  UpdateBillingSettingsInput,
  UpdateServiceInput
} from "../validators/billing.validator.js";
import { sendInvoiceEmail } from "./email.service.js";
import { renderInvoicePdf, type InvoicePdfDocument } from "./invoice-pdf.service.js";
import {
  readBillingAttachment,
  removeBillingAttachments,
  storeBillingAttachments
} from "./private-billing-storage.service.js";

type Transaction = Prisma.TransactionClient;

const defaultSettings = {
  currency: "PKR",
  contactEmail: null,
  contactPhone: null,
  organizationAddress: null,
  taxPercent: 0,
  discountPercent: 0,
  dueDays: 14,
  billingDay: 1,
  timeZone: "Asia/Karachi",
  autoIssue: false,
  managerCanCreateBills: true,
  managerCanVerifyBills: true,
  managerCanSendInvoices: true,
  fieldWorkerCanCreateBills: false
};

function cents(value: number | string | { toString(): string }): number {
  return Math.round(Number(value.toString()) * 100);
}

function decimal(centsValue: number): string {
  return (centsValue / 100).toFixed(2);
}

function isClientVisibleStatus(status: InvoiceStatus): boolean {
  return status === InvoiceStatus.APPROVED ||
    status === InvoiceStatus.ISSUED ||
    status === InvoiceStatus.PAID ||
    status === InvoiceStatus.PARTIALLY_PAID ||
    status === InvoiceStatus.OVERDUE;
}

function isEditableBillStatus(status: InvoiceStatus): boolean {
  return status === InvoiceStatus.DRAFT || status === InvoiceStatus.CORRECTION_REQUIRED;
}

function percentBasisPoints(value: number | string | { toString(): string }): number {
  return Math.round(Number(value.toString()) * 100);
}

function calculateTotals(
  subtotalCents: number,
  taxPercent: number | string | { toString(): string },
  discountPercent: number | string | { toString(): string },
  extraChargeCents: number,
  creditCents: number
) {
  const percentDiscount = Math.round(subtotalCents * percentBasisPoints(discountPercent) / 10_000);
  const discountCents = percentDiscount + creditCents;
  const taxableCents = subtotalCents - discountCents + extraChargeCents;
  if (taxableCents < 0) {
    throw new ApiError(409, "BILLING_ADJUSTMENT_EXCEEDS_TOTAL", "Discounts cannot exceed the invoice subtotal and charges.");
  }
  const taxCents = Math.round(taxableCents * percentBasisPoints(taxPercent) / 10_000);
  const totalCents = taxableCents + taxCents;
  if (totalCents > 999_999_999_999) {
    throw new ApiError(400, "INVOICE_AMOUNT_LIMIT", "The invoice total exceeds the supported amount.");
  }
  return {
    subtotal: decimal(subtotalCents),
    taxAmount: decimal(taxCents),
    additionalCharges: decimal(extraChargeCents),
    discount: decimal(discountCents),
    manualDiscount: decimal(creditCents),
    total: decimal(totalCents)
  };
}

export function calculateInvoiceAmounts(
  subtotal: number,
  taxPercent: number,
  discountPercent: number,
  additionalCharges = 0,
  credits = 0
) {
  return calculateTotals(
    cents(subtotal),
    taxPercent,
    discountPercent,
    cents(additionalCharges),
    cents(credits)
  );
}

async function settingsFor(transaction: Transaction, organizationId: string, create = false) {
  if (create) {
    return transaction.billingSettings.upsert({
      where: { organizationId },
      create: { organizationId },
      update: {}
    });
  }
  return (await transaction.billingSettings.findUnique({ where: { organizationId } })) ?? defaultSettings;
}

function dateRange(periodStart: string, periodEnd: string): { start: Date; end: Date } {
  return {
    start: new Date(`${periodStart}T00:00:00.000Z`),
    end: new Date(`${periodEnd}T23:59:59.999Z`)
  };
}

function invoicePeriodLabel(start: Date, end: Date): string {
  const month = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
  if (start.getUTCFullYear() === end.getUTCFullYear() && start.getUTCMonth() === end.getUTCMonth()) {
    return month.format(start);
  }
  return `${start.toISOString().slice(0, 10)} - ${end.toISOString().slice(0, 10)}`;
}

const invoiceInclude = {
  organization: { select: { name: true } },
  complaint: { select: { reference: true } },
  violationFine: {
    select: {
      id: true,
      reason: true,
      amount: true,
      currency: true,
      violation: {
        select: {
          title: true,
          clientProperty: {
            select: {
              property: { select: { name: true, code: true } }
            }
          }
        }
      }
    }
  },
  taskAssignment: { select: { id: true, endedAt: true } },
  createdBy: { select: { id: true, displayName: true, email: true, role: { select: { code: true } } } },
  verifiedBy: { select: { id: true, displayName: true } },
  approvedBy: { select: { id: true, displayName: true } },
  clientProfile: {
    select: {
      id: true,
      user: { select: { id: true, email: true, displayName: true } }
    }
  },
  items: {
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      maintenanceServiceId: true,
      descriptionSnapshot: true,
      serviceCategorySnapshot: true,
      chargeType: true,
      propertySnapshot: true,
      quantity: true,
      unitPrice: true,
      lineTotal: true
    }
  },
  adjustments: {
    orderBy: { createdAt: "asc" as const },
    select: { type: true, amount: true, reason: true, createdAt: true }
  },
  payments: {
    orderBy: { receivedAt: "asc" as const },
    select: { amount: true, reference: true, paymentMethod: true, receiptNumber: true, receivedAt: true }
  },
  emailLogs: {
    orderBy: { attempt: "desc" as const },
    select: { attempt: true, status: true, recipient: true, error: true, attemptedAt: true, sentAt: true }
  },
  verificationHistory: {
    orderBy: { createdAt: "asc" as const },
    select: {
      event: true,
      fromStatus: true,
      toStatus: true,
      reason: true,
      createdAt: true,
      actor: { select: { displayName: true, role: { select: { code: true } } } }
    }
  },
  attachments: {
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      originalName: true,
      contentType: true,
      sizeBytes: true,
      uploadedByUserId: true,
      createdAt: true
    }
  }
} satisfies Prisma.InvoiceInclude;

type LoadedInvoice = Prisma.InvoiceGetPayload<{ include: typeof invoiceInclude }>;

function invoicePdfData(invoice: LoadedInvoice): InvoicePdfDocument {
  const fineItems = invoice.source === InvoiceSource.VIOLATION_FINE && invoice.violationFine
    ? [{
        descriptionSnapshot: `Violation fine: ${invoice.violationFine.reason}`,
        serviceCategorySnapshot: `Violation: ${invoice.violationFine.violation.title}`,
        chargeType: InvoiceChargeType.ADDITIONAL,
        propertySnapshot: `${invoice.violationFine.violation.clientProperty.property.name} (${invoice.violationFine.violation.clientProperty.property.code})`,
        quantity: 1,
        unitPrice: invoice.violationFine.amount.toString(),
        lineTotal: invoice.violationFine.amount.toString()
      }]
    : [];
  return {
    organizationName: invoice.organizationNameSnapshot || invoice.organization.name,
    organizationAddress: invoice.organizationAddressSnapshot,
    organizationContactEmail: invoice.organizationContactEmail,
    organizationContactPhone: invoice.organizationContactPhone,
    invoiceNumber: invoice.invoiceNumber,
    complaintReference: invoice.complaint?.reference ?? null,
    currency: invoice.currency,
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
    generatedAt: invoice.generatedAt,
    dueAt: invoice.dueAt,
    status: invoice.status,
    clientName: invoice.clientProfile.user.displayName,
    clientEmail: invoice.clientProfile.user.email,
    subtotal: invoice.subtotal.toString(),
    taxPercent: invoice.taxPercent.toString(),
    taxAmount: invoice.taxAmount.toString(),
    additionalCharges: invoice.additionalCharges.toString(),
    discount: invoice.discount.toString(),
    total: invoice.total.toString(),
    items: invoice.items.length > 0 ? invoice.items.map((item) => ({
      descriptionSnapshot: item.descriptionSnapshot,
      serviceCategorySnapshot: item.serviceCategorySnapshot,
      chargeType: item.chargeType,
      propertySnapshot: item.propertySnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice.toString(),
      lineTotal: item.lineTotal.toString()
    })) : fineItems,
    adjustments: invoice.adjustments.map((adjustment) => ({
      type: adjustment.type,
      amount: adjustment.amount.toString(),
      reason: adjustment.reason
    }))
  };
}

async function fetchInvoiceForEmail(organizationId: string, invoiceId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.invoice.findFirst({
      where: { id: invoiceId, organizationId },
      include: invoiceInclude
    })
  );
}

async function deliverInvoiceEmail(
  organizationId: string,
  invoiceId: string,
  attempt: number,
  recipient: string,
  actorUserId: string | null
): Promise<InvoiceEmailStatus> {
  const invoice = await fetchInvoiceForEmail(organizationId, invoiceId);
  if (!invoice) {
    throw new ApiError(404, "INVOICE_NOT_FOUND", "The invoice was not found.");
  }
  const properties = [
    ...new Set([
      ...invoice.items.map((item) => item.propertySnapshot),
      ...(invoice.violationFine
        ? [`${invoice.violationFine.violation.clientProperty.property.name} (${invoice.violationFine.violation.clientProperty.property.code})`]
        : [])
    ])
  ];
  let status: InvoiceEmailStatus = InvoiceEmailStatus.SENT;
  let failure: string | null = null;
  try {
    const pdf = await renderInvoicePdf(invoicePdfData(invoice));
    await sendInvoiceEmail({
      recipient,
      clientName: invoice.clientProfile.user.displayName,
      billingPeriod: invoicePeriodLabel(invoice.periodStart, invoice.periodEnd),
      invoiceNumber: invoice.invoiceNumber,
      complaintReference: invoice.complaint?.reference ?? null,
      propertyNames: properties,
      subtotal: invoice.subtotal.toString(),
      taxAmount: invoice.taxAmount.toString(),
      additionalCharges: invoice.additionalCharges.toString(),
      discount: invoice.discount.toString(),
      total: invoice.total.toString(),
      dueDate: new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(invoice.dueAt),
      currency: invoice.currency,
      pdf
    });
  } catch (error) {
    status = InvoiceEmailStatus.FAILED;
    failure = error instanceof Error ? error.message.slice(0, 500) : "Email delivery failed.";
  }
  await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.invoiceEmailLog.updateMany({
      where: { organizationId, invoiceId, attempt },
      data: {
        status,
        error: failure,
        sentAt: status === InvoiceEmailStatus.SENT ? new Date() : null
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: status === InvoiceEmailStatus.SENT ? "INVOICE_EMAIL_DELIVERED" : "INVOICE_EMAIL_FAILED",
        entityType: "INVOICE",
        entityId: invoiceId,
        changes: { attempt, status, error: failure }
      }
    });
  });
  return status;
}

async function loadInvoice(
  transaction: Transaction,
  organizationId: string,
  invoiceId: string,
  clientUserId?: string
): Promise<LoadedInvoice> {
  const invoice = await transaction.invoice.findFirst({
    where: {
      id: invoiceId,
      organizationId,
      ...(clientUserId
        ? {
            clientProfile: { userId: clientUserId },
            status: {
              in: [
                InvoiceStatus.APPROVED,
                InvoiceStatus.ISSUED,
                InvoiceStatus.PAID,
                InvoiceStatus.PARTIALLY_PAID,
                InvoiceStatus.OVERDUE
              ]
            }
          }
        : {})
    },
    include: invoiceInclude
  });
  if (!invoice) {
    throw new ApiError(404, "INVOICE_NOT_FOUND", "The invoice was not found.");
  }
  return invoice;
}

function clientSafeEmailLogs(invoice: LoadedInvoice) {
  return invoice.emailLogs.map(({ attempt, status, attemptedAt, sentAt }) => ({
    attempt,
    status,
    attemptedAt,
    sentAt
  }));
}

function clientSafeInvoice(invoice: LoadedInvoice) {
  return {
    id: invoice.id,
    clientProfileId: invoice.clientProfileId,
    invoiceNumber: invoice.invoiceNumber,
    source: invoice.source,
    organizationNameSnapshot: invoice.organizationNameSnapshot,
    organizationContactEmail: invoice.organizationContactEmail,
    organizationContactPhone: invoice.organizationContactPhone,
    organizationAddressSnapshot: invoice.organizationAddressSnapshot,
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
    status: invoice.status,
    currency: invoice.currency,
    subtotal: invoice.subtotal,
    taxPercent: invoice.taxPercent,
    taxAmount: invoice.taxAmount,
    additionalCharges: invoice.additionalCharges,
    discount: invoice.discount,
    total: invoice.total,
    generatedAt: invoice.generatedAt,
    dueAt: invoice.dueAt,
    issuedAt: invoice.issuedAt,
    complaintId: invoice.complaintId,
    violationFineId: invoice.violationFineId,
    createdAt: invoice.createdAt,
    updatedAt: invoice.updatedAt,
    organization: invoice.organization,
    complaint: invoice.complaint,
    clientProfile: invoice.clientProfile,
    items: invoice.items.map(({ maintenanceServiceId: _maintenanceServiceId, ...item }) => item),
    adjustments: invoice.adjustments,
    payments: invoice.payments,
    emailLogs: clientSafeEmailLogs(invoice)
  };
}

async function refreshOverdueInvoices(transaction: Transaction, organizationId: string): Promise<void> {
  await transaction.invoice.updateMany({
    where: {
      organizationId,
      status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID] },
      dueAt: { lt: new Date() }
    },
    data: { status: InvoiceStatus.OVERDUE }
  });
}

async function invoiceEmailRecipient(
  transaction: Transaction,
  invoiceId: string,
  organizationId: string
): Promise<string> {
  const invoice = await transaction.invoice.findFirst({
    where: { id: invoiceId, organizationId },
    select: {
      status: true,
      clientProfile: { select: { user: { select: { email: true, status: true, deletedAt: true } } } }
    }
  });
  if (!invoice) throw new ApiError(404, "INVOICE_NOT_FOUND", "The invoice was not found.");
  if (!isClientVisibleStatus(invoice.status)) {
    if (invoice.status !== InvoiceStatus.APPROVED) {
      throw new ApiError(409, "INVOICE_NOT_ISSUED", "Only approved or issued invoices can be emailed.");
    }
  }
  if (invoice.clientProfile.user.status !== UserStatus.ACTIVE || invoice.clientProfile.user.deletedAt) {
    throw new ApiError(409, "CLIENT_NOT_ACTIVE", "The invoice recipient is not an active account.");
  }
  return invoice.clientProfile.user.email;
}

async function sendEmailAttempt(
  organizationId: string,
  invoiceId: string,
  recipient: string,
  attempt: number,
  actorUserId: string | null
) {
  return deliverInvoiceEmail(organizationId, invoiceId, attempt, recipient, actorUserId);
}

async function reconcileComplaintInvoiceDelivery(
  organizationId: string,
  invoiceId: string,
  actorUserId: string | null,
  emailStatus: InvoiceEmailStatus
): Promise<InvoiceStatus | null> {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const invoice = await transaction.invoice.findFirst({
      where: { organizationId, id: invoiceId, source: InvoiceSource.COMPLAINT },
      select: { status: true, createdByUserId: true }
    });
    if (!invoice) return null;
    if (emailStatus === InvoiceEmailStatus.FAILED && invoice.status === InvoiceStatus.ISSUED) {
      const previouslyDelivered = await transaction.invoiceEmailLog.findFirst({
        where: { organizationId, invoiceId, status: InvoiceEmailStatus.SENT },
        select: { id: true }
      });
      if (previouslyDelivered) return invoice.status;
      await transaction.invoice.update({
        where: { id: invoiceId },
        data: { status: InvoiceStatus.APPROVED, issuedAt: null, issuedByUserId: null }
      });
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId,
          action: "COMPLAINT_INVOICE_EMAIL_FAILED",
          entityType: "INVOICE",
          entityId: invoiceId,
          changes: { status: InvoiceStatus.APPROVED }
        }
      });
      return InvoiceStatus.APPROVED;
    }
    if (emailStatus === InvoiceEmailStatus.SENT && invoice.status === InvoiceStatus.APPROVED) {
      const issuedAt = new Date();
      await transaction.invoice.update({
        where: { id: invoiceId },
        data: { status: InvoiceStatus.ISSUED, issuedAt, issuedByUserId: actorUserId }
      });
      await addInvoiceHistory(transaction, {
        organizationId,
        invoiceId,
        actorUserId: actorUserId ?? invoice.createdByUserId!,
        event: InvoiceVerificationEvent.ISSUED,
        fromStatus: InvoiceStatus.APPROVED,
        toStatus: InvoiceStatus.ISSUED
      });
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId,
          action: "COMPLAINT_INVOICE_EMAIL_DELIVERED",
          entityType: "INVOICE",
          entityId: invoiceId,
          changes: { status: InvoiceStatus.ISSUED }
        }
      });
      return InvoiceStatus.ISSUED;
    }
    return invoice.status;
  });
}

export async function listServices(organizationId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.maintenanceService.findMany({
      where: { organizationId },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        description: true,
        isActive: true,
        category: { select: { id: true, name: true } },
        pricing: { select: { unitPrice: true, currency: true, updatedAt: true } }
      }
    })
  );
}

export async function listBillingProperties(organizationId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.property.findMany({
      where: { organizationId, isActive: true, deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, code: true }
    })
  );
}

export async function createService(
  organizationId: string,
  userId: string,
  input: CreateServiceInput
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const category = await transaction.serviceCategory.upsert({
      where: { organizationId_name: { organizationId, name: input.category } },
      create: { organizationId, name: input.category },
      update: { isActive: true }
    });
    const service = await transaction.maintenanceService.create({
      data: {
        organizationId,
        categoryId: category.id,
        name: input.name,
        description: input.description || null
      },
      select: { id: true, name: true }
    });
    const settings = await settingsFor(transaction, organizationId, true);
    await transaction.servicePricing.create({
      data: {
        organizationId,
        serviceId: service.id,
        unitPrice: decimal(cents(input.unitPrice)),
        currency: settings.currency,
        updatedById: userId
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "MAINTENANCE_SERVICE_CREATED",
        entityType: "MAINTENANCE_SERVICE",
        entityId: service.id,
        changes: { category: input.category, name: input.name, unitPrice: decimal(cents(input.unitPrice)) }
      }
    });
    return service;
  });
}

export async function updateService(
  organizationId: string,
  userId: string,
  serviceId: string,
  input: UpdateServiceInput
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const service = await transaction.maintenanceService.findFirst({
      where: { id: serviceId, organizationId },
      select: { id: true, categoryId: true, name: true, pricing: { select: { unitPrice: true } } }
    });
    if (!service) throw new ApiError(404, "SERVICE_NOT_FOUND", "The maintenance service was not found.");
    let categoryId = service.categoryId;
    if (input.category) {
      categoryId = (await transaction.serviceCategory.upsert({
        where: { organizationId_name: { organizationId, name: input.category } },
        create: { organizationId, name: input.category },
        update: { isActive: true }
      })).id;
    }
    const updated = await transaction.maintenanceService.update({
      where: { id: service.id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description || null } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        categoryId
      },
      select: { id: true, name: true, isActive: true }
    });
    if (input.unitPrice !== undefined) {
      const settings = await settingsFor(transaction, organizationId, true);
      await transaction.servicePricing.upsert({
        where: { organizationId_serviceId: { organizationId, serviceId } },
        create: {
          organizationId,
          serviceId,
          updatedById: userId,
          unitPrice: decimal(cents(input.unitPrice)),
          currency: settings.currency
        },
        update: {
          unitPrice: decimal(cents(input.unitPrice)),
          currency: settings.currency,
          updatedById: userId
        }
      });
    }
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "MAINTENANCE_SERVICE_UPDATED",
        entityType: "MAINTENANCE_SERVICE",
        entityId: service.id,
        changes: {
          from: {
            name: service.name,
            unitPrice: service.pricing?.unitPrice.toString() ?? null,
            categoryId: service.categoryId
          },
          to: {
            name: updated.name,
            unitPrice: input.unitPrice !== undefined
              ? decimal(cents(input.unitPrice))
              : service.pricing?.unitPrice.toString() ?? null,
            categoryId
          }
        }
      }
    });
    return updated;
  });
}

export async function getBillingSettings(organizationId: string) {
  return withOrganizationTransaction(organizationId, async (transaction) =>
    settingsFor(transaction, organizationId, true)
  );
}

export async function updateBillingSettings(
  organizationId: string,
  input: UpdateBillingSettingsInput,
  actorUserId: string
) {
  if (input.timeZone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: input.timeZone }).format(new Date());
    } catch {
      throw new ApiError(400, "INVALID_TIME_ZONE", "The configured time zone is not supported.");
    }
  }
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const settings = await settingsFor(transaction, organizationId, true);
    const updated = await transaction.billingSettings.update({
      where: { organizationId },
      data: input
    });
    if (input.currency && input.currency !== settings.currency) {
      await transaction.servicePricing.updateMany({
        where: { organizationId },
        data: { currency: input.currency }
      });
    }
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "BILLING_SETTINGS_UPDATED",
        entityType: "BILLING_SETTINGS",
        entityId: organizationId,
        changes: Object.fromEntries(
          Object.entries(input).filter(([, value]) => value !== undefined)
        )
      }
    });
    return updated;
  });
}

export async function listCompletedWork(organizationId: string) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const complaints = await transaction.complaint.findMany({
      where: {
        organizationId,
        deletedAt: null,
        status: { in: [ComplaintStatus.VERIFIED, ComplaintStatus.CLOSED] },
        assignments: {
          some: {
            status: AssignmentStatus.COMPLETED,
            endedAt: { not: null },
            invoiceItems: { none: {} }
          }
        }
      },
      orderBy: { resolvedAt: "desc" },
      select: {
        id: true,
        reference: true,
        title: true,
        status: true,
        billable: true,
        billableQuantity: true,
        maintenanceServiceId: true,
        resolvedAt: true,
        clientProperty: {
          select: {
            property: { select: { code: true, name: true } },
            clientProfile: { select: { user: { select: { displayName: true } } } }
          }
        },
        assignments: {
          where: { status: AssignmentStatus.COMPLETED, endedAt: { not: null }, invoiceItems: { none: {} } },
          orderBy: { endedAt: "desc" },
          take: 1,
          select: { id: true, endedAt: true }
        }
      }
    });
    return complaints;
  });
}

export async function setWorkBillable(
  organizationId: string,
  actorUserId: string,
  complaintId: string,
  input: { billable: boolean; maintenanceServiceId?: string; quantity: number }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const complaint = await transaction.complaint.findFirst({
      where: {
        id: complaintId,
        organizationId,
        deletedAt: null,
        status: { in: [ComplaintStatus.VERIFIED, ComplaintStatus.CLOSED] },
        assignments: {
          some: { status: AssignmentStatus.COMPLETED, endedAt: { not: null }, invoiceItems: { none: {} } }
        }
      },
      select: { id: true, billable: true, maintenanceServiceId: true, billableQuantity: true }
    });
    if (!complaint) {
      throw new ApiError(409, "WORK_NOT_APPROVED", "Only verified, unbilled completed work can be configured for billing.");
    }
    const hasInvoiceItem = await transaction.invoiceItem.findFirst({
      where: {
        organizationId,
        complaintId,
        taskAssignment: { status: AssignmentStatus.COMPLETED }
      },
      select: { id: true }
    });
    if (hasInvoiceItem) {
      throw new ApiError(409, "WORK_ALREADY_BILLED", "Billed work cannot be changed; use an invoice adjustment.");
    }
    if (input.billable) {
      const service = await transaction.maintenanceService.findFirst({
        where: {
          id: input.maintenanceServiceId,
          organizationId,
          isActive: true,
          pricing: { isNot: null }
        },
        select: { id: true }
      });
      if (!service) {
        throw new ApiError(400, "SERVICE_PRICE_REQUIRED", "Choose an active service with a configured price.");
      }
    }
    await transaction.complaint.update({
      where: { id: complaint.id },
      data: {
        billable: input.billable,
        maintenanceServiceId: input.billable ? input.maintenanceServiceId : null,
        billableQuantity: input.billable ? input.quantity : 1
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: input.billable ? "WORK_MARKED_BILLABLE" : "WORK_MARKED_NON_BILLABLE",
        entityType: "COMPLAINT",
        entityId: complaint.id,
        changes: {
          previousBillable: complaint.billable,
          previousServiceId: complaint.maintenanceServiceId,
          billable: input.billable,
          maintenanceServiceId: input.billable ? input.maintenanceServiceId : null,
          quantity: input.billable ? input.quantity : 1
        }
      }
    });
    return { complaintId, billable: input.billable };
  });
}

async function buildClientInvoiceLines(
  transaction: Transaction,
  organizationId: string,
  clientProfileId: string,
  start: Date,
  end: Date,
  existingDraftInvoiceId?: string
) {
  return transaction.taskAssignment.findMany({
    where: {
      organizationId,
      status: AssignmentStatus.COMPLETED,
      endedAt: { gte: start, lte: end },
      invoiceItems: {
        none: existingDraftInvoiceId
          ? { invoiceId: { not: existingDraftInvoiceId } }
          : {}
      },
      complaint: {
        organizationId,
        deletedAt: null,
        status: { in: [ComplaintStatus.VERIFIED, ComplaintStatus.CLOSED] },
        billable: true,
        maintenanceService: {
          is: { isActive: true, pricing: { isNot: null } }
        },
        clientProperty: { clientProfileId }
      }
    },
    orderBy: { endedAt: "asc" },
    select: {
      id: true,
      complaint: {
        select: {
          id: true,
          billableQuantity: true,
          maintenanceServiceId: true,
          title: true,
          maintenanceService: {
            select: {
              name: true,
              category: { select: { name: true } },
              pricing: { select: { unitPrice: true } }
            }
          },
          clientProperty: {
            select: {
              property: { select: { code: true, name: true } }
            }
          }
        }
      }
    }
  });
}

async function buildInvoicePreview(
  transaction: Transaction,
  organizationId: string,
  periodStart: string,
  periodEnd: string
) {
  const { start, end } = dateRange(periodStart, periodEnd);
  const settings = await settingsFor(transaction, organizationId);
  const clients = await transaction.clientProfile.findMany({
    where: {
      organizationId,
      deletedAt: null,
      user: { status: UserStatus.ACTIVE, deletedAt: null, role: { code: RoleCode.CLIENT } }
    },
    orderBy: { user: { displayName: "asc" } },
    select: { id: true, user: { select: { displayName: true, email: true } } }
  });
  const dueAt = new Date(Date.now() + settings.dueDays * 86_400_000);
  const previews = [];
  for (const client of clients) {
    const assignments = await buildClientInvoiceLines(transaction, organizationId, client.id, start, end);
    const items = assignments.flatMap((assignment) => {
      const service = assignment.complaint.maintenanceService;
      if (!service?.pricing) return [];
      const unitCents = cents(service.pricing.unitPrice);
      const quantity = assignment.complaint.billableQuantity;
      return [{
        taskAssignmentId: assignment.id,
        description: service.name,
        property: `${assignment.complaint.clientProperty.property.name} (${assignment.complaint.clientProperty.property.code})`,
        quantity,
        unitPrice: decimal(unitCents),
        lineTotal: decimal(unitCents * quantity)
      }];
    });
    const subtotalCents = items.reduce((sum, item) => sum + cents(item.lineTotal), 0);
    const totals = calculateTotals(subtotalCents, settings.taxPercent, settings.discountPercent, 0, 0);
    previews.push({
      clientProfileId: client.id,
      clientName: client.user.displayName,
      clientEmail: client.user.email,
      itemCount: items.length,
      items,
      ...totals,
      currency: settings.currency,
      dueAt
    });
  }
  return previews;
}

export async function previewInvoices(
  organizationId: string,
  periodStart: string,
  periodEnd: string
) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    buildInvoicePreview(transaction, organizationId, periodStart, periodEnd)
  );
}

export async function generateInvoiceDrafts(
  organizationId: string,
  periodStart: string,
  periodEnd: string,
  actorUserId: string | null = null
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const settings = await settingsFor(transaction, organizationId, true);
    await transaction.$queryRaw`
      SELECT organization_id FROM billing_settings
      WHERE organization_id = ${organizationId}::uuid FOR UPDATE
    `;
    const { start, end } = dateRange(periodStart, periodEnd);
    const clients = await transaction.clientProfile.findMany({
      where: {
        organizationId,
        deletedAt: null,
        user: { status: UserStatus.ACTIVE, deletedAt: null, role: { code: RoleCode.CLIENT } }
      },
      orderBy: { user: { displayName: "asc" } },
      select: { id: true }
    });
    let created = 0;
    let regenerated = 0;
    let skippedFinalized = 0;
    const invoiceIds: string[] = [];
    const organization = await transaction.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true }
    });
    for (const client of clients) {
      const current = await transaction.invoice.findFirst({
        where: {
          organizationId,
          clientProfileId: client.id,
          periodStart: start,
          periodEnd: end,
          source: InvoiceSource.MONTHLY
        },
        select: { id: true, status: true }
      });
      if (current && current.status !== InvoiceStatus.DRAFT) {
        skippedFinalized++;
        continue;
      }
      const assignments = await buildClientInvoiceLines(
        transaction,
        organizationId,
        client.id,
        start,
        end,
        current?.id
      );
      const lines = assignments.flatMap((assignment) => {
        const service = assignment.complaint.maintenanceService;
        if (!service?.pricing) return [];
        const quantity = assignment.complaint.billableQuantity;
        const unitCents = cents(service.pricing.unitPrice);
        return [{
          organizationId,
          taskAssignmentId: assignment.id,
          complaintId: assignment.complaint.id,
          maintenanceServiceId: assignment.complaint.maintenanceServiceId ?? "",
          descriptionSnapshot: service.name,
          serviceCategorySnapshot: service.category.name,
          chargeType: InvoiceChargeType.SERVICE,
          propertySnapshot: `${assignment.complaint.clientProperty.property.name} (${assignment.complaint.clientProperty.property.code})`,
          quantity,
          unitPrice: decimal(unitCents),
          lineTotal: decimal(unitCents * quantity)
        }];
      });
      if (lines.length === 0 && !current) continue;
      const subtotalCents = lines.reduce((sum, line) => sum + cents(line.lineTotal), 0);
      let invoiceId = current?.id;
      if (current) {
        await transaction.invoiceItem.deleteMany({ where: { organizationId, invoiceId: current.id } });
        regenerated++;
      } else {
        const invoice = await transaction.invoice.create({
          data: {
            organizationId,
            clientProfileId: client.id,
            source: InvoiceSource.MONTHLY,
            invoiceNumber: `CMP-${periodStart.replaceAll("-", "").slice(0, 6)}-${randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`,
            organizationNameSnapshot: organization.name,
            organizationContactEmail: settings.contactEmail,
            organizationContactPhone: settings.contactPhone,
            organizationAddressSnapshot: settings.organizationAddress,
            periodStart: start,
            periodEnd: end,
            currency: settings.currency,
            taxPercent: settings.taxPercent,
            dueAt: new Date(Date.now() + settings.dueDays * 86_400_000),
            subtotal: "0.00",
            taxAmount: "0.00",
            total: "0.00"
          },
          select: { id: true }
        });
        invoiceId = invoice.id;
        created++;
      }
      if (!invoiceId) continue;
      await transaction.invoiceItem.createMany({
        data: lines.map((line) => ({ ...line, invoiceId }))
      });
      const adjustments = current
        ? await transaction.invoiceAdjustment.groupBy({
            by: ["type"],
            where: { organizationId, invoiceId, invoice: { status: InvoiceStatus.DRAFT } },
            _sum: { amount: true }
          })
        : [];
      const extraCharges = adjustments
        .filter((item) => item.type === InvoiceAdjustmentType.CHARGE)
        .reduce((sum, item) => sum + cents(item._sum.amount ?? 0), 0);
      const credits = adjustments
        .filter((item) => item.type === InvoiceAdjustmentType.CREDIT)
        .reduce((sum, item) => sum + cents(item._sum.amount ?? 0), 0);
      const totals = calculateTotals(
        subtotalCents,
        settings.taxPercent,
        settings.discountPercent,
        extraCharges,
        credits
      );
      await transaction.invoice.update({
        where: { id: invoiceId },
        data: {
          currency: settings.currency,
          organizationNameSnapshot: organization.name,
          organizationContactEmail: settings.contactEmail,
          organizationContactPhone: settings.contactPhone,
          organizationAddressSnapshot: settings.organizationAddress,
          taxPercent: settings.taxPercent,
          ...totals
        }
      });
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId,
          action: current ? "INVOICE_DRAFT_REGENERATED" : "INVOICE_DRAFT_GENERATED",
          entityType: "INVOICE",
          entityId: invoiceId,
          changes: {
            periodStart,
            periodEnd,
            itemCount: lines.length,
            ...totals
          }
        }
      });
      invoiceIds.push(invoiceId);
    }
    return { created, regenerated, skippedFinalized, invoiceIds };
  });
}

function billingMonthRange(month: string): { start: Date; end: Date } {
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    start: new Date(Date.UTC(year ?? 0, (monthNumber ?? 1) - 1, 1)),
    end: new Date(Date.UTC(year ?? 0, monthNumber ?? 1, 0))
  };
}

async function addInvoiceHistory(
  transaction: Transaction,
  input: {
    organizationId: string;
    invoiceId: string;
    actorUserId: string;
    event: InvoiceVerificationEvent;
    fromStatus: InvoiceStatus | null;
    toStatus: InvoiceStatus | null;
    reason?: string;
  }
) {
  await transaction.invoiceVerificationHistory.create({
    data: {
      organizationId: input.organizationId,
      invoiceId: input.invoiceId,
      actorUserId: input.actorUserId,
      event: input.event,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      reason: input.reason ?? null
    }
  });
}

async function requireBillCreationPermission(
  transaction: Transaction,
  organizationId: string,
  role: RoleCode
) {
  const settings = await settingsFor(transaction, organizationId);
  const allowed =
    role === RoleCode.ADMIN ||
    role === RoleCode.WORKER ||
    (role === RoleCode.MANAGER && settings.managerCanCreateBills) ||
    (role === RoleCode.FIELD_WORKER && settings.fieldWorkerCanCreateBills);
  if (!allowed) {
    throw new ApiError(403, "BILL_CREATION_FORBIDDEN", "Your organization has not authorized you to create maintenance bills.");
  }
}

export async function getBillingWorkflowPermissions(
  organizationId: string,
  role: RoleCode
) {
  const settings = await withOrganizationTransaction(organizationId, (transaction) =>
    settingsFor(transaction, organizationId)
  );
  return {
    canCreateBills:
      role === RoleCode.ADMIN ||
      role === RoleCode.WORKER ||
      (role === RoleCode.MANAGER && settings.managerCanCreateBills) ||
      (role === RoleCode.FIELD_WORKER && settings.fieldWorkerCanCreateBills),
    canVerifyBills: role === RoleCode.ADMIN || (role === RoleCode.MANAGER && settings.managerCanVerifyBills),
    canSendInvoices: role === RoleCode.ADMIN || (role === RoleCode.MANAGER && settings.managerCanSendInvoices),
    canApplyDiscount: role === RoleCode.ADMIN || role === RoleCode.MANAGER,
    managerCanCreateBills: settings.managerCanCreateBills,
    managerCanVerifyBills: settings.managerCanVerifyBills,
    managerCanSendInvoices: settings.managerCanSendInvoices,
    fieldWorkerCanCreateBills: settings.fieldWorkerCanCreateBills
  };
}

export async function listBillableServices(organizationId: string, role: RoleCode) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await requireBillCreationPermission(transaction, organizationId, role);
    return transaction.maintenanceService.findMany({
      where: { organizationId, isActive: true },
      orderBy: [{ category: { name: "asc" } }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        description: true,
        category: { select: { name: true } },
        pricing: { select: { unitPrice: true, currency: true } }
      }
    });
  });
}

export async function listEligibleComplaintTasks(
  organizationId: string,
  userId: string,
  role: RoleCode
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await requireBillCreationPermission(transaction, organizationId, role);
    return transaction.taskAssignment.findMany({
      where: {
        organizationId,
        status: AssignmentStatus.COMPLETED,
        endedAt: { not: null },
        ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
          ? { employeeProfile: { userId, isActive: true, deletedAt: null } }
          : {}),
        complaint: {
          organizationId,
          deletedAt: null,
          billable: true,
          status: { in: [ComplaintStatus.VERIFIED, ComplaintStatus.CLOSED] },
          invoices: { none: { source: InvoiceSource.COMPLAINT } },
          invoiceItems: { none: {} }
        }
      },
      orderBy: { endedAt: "desc" },
      select: {
        id: true,
        endedAt: true,
        complaint: {
          select: {
            id: true,
            reference: true,
            title: true,
            clientProperty: {
              select: {
                clientProfileId: true,
                clientProfile: { select: { user: { select: { displayName: true, email: true } } } },
                property: { select: { id: true, code: true, name: true } }
              }
            },
            category: { select: { name: true } }
          }
        }
      }
    });
  });
}

async function createInvoiceLines(
  transaction: Transaction,
  organizationId: string,
  invoiceId: string,
  assignmentId: string,
  complaintId: string,
  propertySnapshot: string,
  items: ComplaintBillInput["items"] | ComplaintBillUpdateInput["items"]
) {
  const serviceIds = [...new Set(items.flatMap((item) =>
    item.maintenanceServiceId ? [item.maintenanceServiceId] : []
  ))];
  const services = serviceIds.length
    ? await transaction.maintenanceService.findMany({
        where: { organizationId, id: { in: serviceIds }, isActive: true },
        select: { id: true, category: { select: { name: true } } }
      })
    : [];
  const servicesById = new Map(services.map((service) => [service.id, service]));
  for (const item of items) {
    if (item.maintenanceServiceId && !servicesById.has(item.maintenanceServiceId)) {
      throw new ApiError(400, "INVALID_BILL_SERVICE", "A selected service is unavailable for this organization.");
    }
  }

  const normalizedItems = items.map((item) => {
    const unitPriceCents = cents(item.unitPrice);
    const lineTotalCents = unitPriceCents * item.quantity;
    if (!Number.isSafeInteger(lineTotalCents) || lineTotalCents > 999_999_999_999) {
      throw new ApiError(400, "INVOICE_AMOUNT_LIMIT", "A bill line exceeds the supported amount.");
    }
    const service = item.maintenanceServiceId
      ? servicesById.get(item.maintenanceServiceId)
      : undefined;
    return {
      organizationId,
      invoiceId,
      taskAssignmentId: assignmentId,
      complaintId,
      maintenanceServiceId: item.maintenanceServiceId ?? null,
      descriptionSnapshot: item.description,
      serviceCategorySnapshot: item.category || service?.category.name || null,
      chargeType: item.chargeType as InvoiceChargeType,
      propertySnapshot,
      quantity: item.quantity,
      unitPrice: decimal(unitPriceCents),
      lineTotal: decimal(lineTotalCents),
      lineTotalCents,
      chargeTypeValue: item.chargeType
    };
  });
  await transaction.invoiceItem.createMany({
    data: normalizedItems.map(({ lineTotalCents: _lineTotalCents, chargeTypeValue: _chargeTypeValue, ...item }) => item)
  });
  const subtotalCents = normalizedItems
    .filter((item) => item.chargeTypeValue !== "ADDITIONAL")
    .reduce((sum, item) => sum + item.lineTotalCents, 0);
  const additionalCents = normalizedItems
    .filter((item) => item.chargeTypeValue === "ADDITIONAL")
    .reduce((sum, item) => sum + item.lineTotalCents, 0);
  return { subtotalCents, additionalCents };
}

function validateComplaintBillPricing(
  role: RoleCode,
  discount: number
) {
  if ((role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER) && discount !== 0) {
    throw new ApiError(403, "BILL_DISCOUNT_FORBIDDEN", "Only administrators and managers may apply a bill discount.");
  }
}

export async function createViolationFineInvoice(
  organizationId: string,
  actorUserId: string,
  role: RoleCode,
  violationId: string,
  fineId: string
) {
  if (role !== RoleCode.ADMIN) {
    throw new ApiError(403, "FORBIDDEN", "Only administrators can generate violation fine invoices.");
  }
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const fine = await transaction.violationFine.findFirst({
      where: {
        id: fineId,
        violationId,
        organizationId,
        status: ViolationFineStatus.APPROVED
      },
      select: {
        id: true,
        amount: true,
        currency: true,
        reason: true,
        dueAt: true,
        approvedAt: true,
        violation: {
          select: {
            title: true,
            clientProperty: {
              select: {
                clientProfileId: true,
                clientProfile: { select: { userId: true } },
                property: { select: { name: true, code: true } }
              }
            }
          }
        }
      }
    });
    if (!fine) {
      throw new ApiError(404, "APPROVED_VIOLATION_FINE_NOT_FOUND", "An approved fine was not found.");
    }
    const existing = await transaction.invoice.findFirst({
      where: { organizationId, violationFineId: fine.id },
      select: { id: true }
    });
    if (existing) {
      throw new ApiError(409, "VIOLATION_FINE_INVOICE_EXISTS", "An invoice already exists for this fine.");
    }
    const settings = await settingsFor(transaction, organizationId, true);
    const organization = await transaction.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { name: true }
    });
    const now = new Date();
    const periodDate = fine.approvedAt ?? now;
    const periodStart = new Date(`${periodDate.toISOString().slice(0, 10)}T00:00:00.000Z`);
    const periodEnd = new Date(`${periodDate.toISOString().slice(0, 10)}T23:59:59.999Z`);
    const dueAt = fine.dueAt ?? new Date(now.getTime() + settings.dueDays * 86_400_000);
    const amount = fine.amount.toString();
    const invoice = await transaction.invoice.create({
      data: {
        organizationId,
        clientProfileId: fine.violation.clientProperty.clientProfileId,
        violationFineId: fine.id,
        invoiceNumber: `CMP-VF-${periodDate.toISOString().slice(0, 10).replaceAll("-", "")}-${randomUUID().replaceAll("-", "").slice(0, 18).toUpperCase()}`,
        source: InvoiceSource.VIOLATION_FINE,
        organizationNameSnapshot: organization.name,
        organizationContactEmail: settings.contactEmail,
        organizationContactPhone: settings.contactPhone,
        organizationAddressSnapshot: settings.organizationAddress,
        periodStart,
        periodEnd,
        status: InvoiceStatus.APPROVED,
        currency: settings.currency,
        subtotal: amount,
        taxPercent: settings.taxPercent,
        taxAmount: "0.00",
        additionalCharges: "0.00",
        discount: "0.00",
        manualDiscount: "0.00",
        total: amount,
        dueAt,
        createdByUserId: actorUserId,
        approvedByUserId: actorUserId,
        approvedAt: now
      },
      select: { id: true }
    });
    await addInvoiceHistory(transaction, {
      organizationId,
      invoiceId: invoice.id,
      actorUserId,
      event: InvoiceVerificationEvent.CREATED,
      fromStatus: null,
      toStatus: InvoiceStatus.APPROVED,
      reason: fine.reason
    });
    await transaction.notification.create({
      data: {
        organizationId,
        recipientUserId: fine.violation.clientProperty.clientProfile.userId,
        type: NotificationType.INVOICE_ISSUED,
        title: "Violation fine invoice generated",
        body: `A fine invoice is available for ${fine.violation.title}.`,
        resourceType: "INVOICE",
        resourceId: invoice.id
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "VIOLATION_FINE_INVOICE_CREATED",
        entityType: "INVOICE",
        entityId: invoice.id,
        changes: {
          violationId,
          fineId: fine.id,
          amount,
          dueAt
        }
      }
    });
    return loadInvoice(transaction, organizationId, invoice.id);
  });
}

export async function createComplaintBill(
  organizationId: string,
  actorUserId: string,
  role: RoleCode,
  input: ComplaintBillInput
) {
  try {
    return await withOrganizationTransaction(organizationId, async (transaction) => {
      await requireBillCreationPermission(transaction, organizationId, role);
      const assignment = await transaction.taskAssignment.findFirst({
        where: {
          id: input.taskAssignmentId,
          organizationId,
          complaintId: input.complaintId,
          status: AssignmentStatus.COMPLETED,
          endedAt: { not: null },
          ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
            ? { employeeProfile: { userId: actorUserId, isActive: true, deletedAt: null } }
            : {}),
          complaint: {
            organizationId,
            deletedAt: null,
            billable: true,
            status: { in: [ComplaintStatus.VERIFIED, ComplaintStatus.CLOSED] }
          }
        },
        select: {
          id: true,
          complaint: {
            select: {
              id: true,
              reference: true,
              clientProperty: {
                select: {
                  clientProfileId: true,
                  property: { select: { name: true, code: true } }
                }
              }
            }
          }
        }
      });
      if (!assignment) {
        throw new ApiError(404, "BILLABLE_TASK_NOT_FOUND", "Choose a completed task associated with this complaint.");
      }
      const duplicate = await transaction.invoice.findFirst({
        where: {
          organizationId,
          source: InvoiceSource.COMPLAINT,
          complaintId: assignment.complaint.id
        },
        select: { id: true }
      });
      const previouslyBilled = await transaction.invoiceItem.findFirst({
        where: {
          organizationId,
          taskAssignmentId: assignment.id,
          invoice: { status: { not: InvoiceStatus.VOID } }
        },
        select: { id: true }
      });
      if (duplicate || previouslyBilled) {
        throw new ApiError(409, "COMPLAINT_ALREADY_BILLED", "This complaint or completed task is already included in an invoice.");
      }

      const settings = await settingsFor(transaction, organizationId, true);
      validateComplaintBillPricing(role, input.discount);
      const { start, end } = billingMonthRange(input.billingMonth);
      const periodStart = `${input.billingMonth}-01`;
      const periodEnd = end.toISOString().slice(0, 10);
      const organization = await transaction.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { name: true }
      });
      const now = new Date();
      const status = input.submitForVerification
        ? InvoiceStatus.PENDING_VERIFICATION
        : InvoiceStatus.DRAFT;
      const invoice = await transaction.invoice.create({
        data: {
          organizationId,
          clientProfileId: assignment.complaint.clientProperty.clientProfileId,
          invoiceNumber: `CMP-${input.billingMonth.replace("-", "")}-${randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`,
          source: InvoiceSource.COMPLAINT,
          organizationNameSnapshot: organization.name,
          organizationContactEmail: settings.contactEmail,
          organizationContactPhone: settings.contactPhone,
          organizationAddressSnapshot: settings.organizationAddress,
          periodStart: start,
          periodEnd: end,
          status,
          currency: settings.currency,
          taxPercent: settings.taxPercent,
          dueAt: new Date(now.getTime() + settings.dueDays * 86_400_000),
          complaintId: assignment.complaint.id,
          taskAssignmentId: assignment.id,
          createdByUserId: actorUserId,
          ...(input.submitForVerification ? { submittedAt: now } : {})
        },
        select: { id: true }
      });
      const propertySnapshot = `${assignment.complaint.clientProperty.property.name} (${assignment.complaint.clientProperty.property.code})`;
      const totals = await createInvoiceLines(
        transaction,
        organizationId,
        invoice.id,
        assignment.id,
        assignment.complaint.id,
        propertySnapshot,
        input.items
      );
      const amountTotals = calculateTotals(
        totals.subtotalCents,
        settings.taxPercent,
        settings.discountPercent,
        totals.additionalCents,
        cents(input.discount)
      );
      await transaction.invoice.update({
        where: { id: invoice.id },
        data: amountTotals
      });
      await addInvoiceHistory(transaction, {
        organizationId,
        invoiceId: invoice.id,
        actorUserId,
        event: InvoiceVerificationEvent.CREATED,
        fromStatus: null,
        toStatus: InvoiceStatus.DRAFT,
        reason: input.remarks
      });
      if (input.submitForVerification) {
        await addInvoiceHistory(transaction, {
          organizationId,
          invoiceId: invoice.id,
          actorUserId,
          event: InvoiceVerificationEvent.SUBMITTED,
          fromStatus: InvoiceStatus.DRAFT,
          toStatus: InvoiceStatus.PENDING_VERIFICATION
        });
      }
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId,
          action: input.submitForVerification ? "COMPLAINT_BILL_SUBMITTED" : "COMPLAINT_BILL_CREATED",
          entityType: "INVOICE",
          entityId: invoice.id,
          changes: {
            complaintReference: assignment.complaint.reference,
            billingMonth: input.billingMonth,
            status,
            ...amountTotals
          }
        }
      });
      return loadInvoice(transaction, organizationId, invoice.id);
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      throw new ApiError(409, "COMPLAINT_ALREADY_BILLED", "This complaint already has a bill.");
    }
    throw error;
  }
}

export async function listComplaintBills(
  organizationId: string,
  userId: string,
  role: RoleCode,
  query: { status?: InvoiceStatus; complaintId?: string; month?: string; search?: string }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    if (role === RoleCode.FIELD_WORKER) await requireBillCreationPermission(transaction, organizationId, role);
    const monthStart = query.month ? new Date(`${query.month}-01T00:00:00.000Z`) : undefined;
    const monthEnd = monthStart
      ? new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0))
      : undefined;
    const search = query.search?.trim();
    return transaction.invoice.findMany({
      where: {
        organizationId,
        source: InvoiceSource.COMPLAINT,
        ...(query.status ? { status: query.status } : {}),
        ...(query.complaintId ? { complaintId: query.complaintId } : {}),
        ...(monthStart && monthEnd ? { periodStart: { lte: monthEnd }, periodEnd: { gte: monthStart } } : {}),
        ...(search
          ? {
              clientProfile: {
                user: {
                  OR: [
                    { displayName: { contains: search, mode: "insensitive" } },
                    { email: { contains: search, mode: "insensitive" } }
                  ]
                }
              }
            }
          : {}),
        ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
          ? { createdByUserId: userId }
          : {})
      },
      orderBy: { createdAt: "desc" },
      include: invoiceInclude
    });
  });
}

export async function getComplaintBill(
  organizationId: string,
  invoiceId: string,
  userId: string,
  role: RoleCode
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const invoice = await transaction.invoice.findFirst({
      where: {
        organizationId,
        id: invoiceId,
        source: InvoiceSource.COMPLAINT,
        ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
          ? { createdByUserId: userId }
          : {})
      },
      include: invoiceInclude
    });
    if (!invoice) throw new ApiError(404, "BILL_NOT_FOUND", "The bill was not found.");
    return invoice;
  });
}

export async function updateComplaintBill(
  organizationId: string,
  invoiceId: string,
  actorUserId: string,
  role: RoleCode,
  input: ComplaintBillUpdateInput
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await requireBillCreationPermission(transaction, organizationId, role);
    const invoice = await transaction.invoice.findFirst({
      where: {
        organizationId,
        id: invoiceId,
        source: InvoiceSource.COMPLAINT,
        ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
          ? { createdByUserId: actorUserId }
          : {})
      },
      include: { items: { select: { id: true } } }
    });
    if (!invoice) throw new ApiError(404, "BILL_NOT_FOUND", "The bill was not found.");
    if (!isEditableBillStatus(invoice.status)) {
      throw new ApiError(409, "BILL_NOT_EDITABLE", "Only draft bills or bills needing correction can be edited.");
    }
    const settings = await settingsFor(transaction, organizationId, true);
    const { start, end } = billingMonthRange(input.billingMonth);
    const assignment = await transaction.taskAssignment.findFirst({
      where: {
        id: invoice.taskAssignmentId ?? "",
        organizationId,
        complaintId: invoice.complaintId ?? "",
        status: AssignmentStatus.COMPLETED,
        endedAt: { not: null },
        complaint: { billable: true },
        ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
          ? { employeeProfile: { userId: actorUserId, isActive: true, deletedAt: null } }
          : {})
      },
      select: {
        id: true,
        complaint: {
          select: {
            id: true,
            clientProperty: { select: { property: { select: { name: true, code: true } } } }
          }
        }
      }
    });
    if (!assignment) throw new ApiError(409, "BILLABLE_TASK_CHANGED", "The associated completed task is no longer available.");
    validateComplaintBillPricing(role, input.discount);
    await transaction.invoiceItem.deleteMany({ where: { organizationId, invoiceId } });
    const propertySnapshot = `${assignment.complaint.clientProperty.property.name} (${assignment.complaint.clientProperty.property.code})`;
    const totals = await createInvoiceLines(
      transaction,
      organizationId,
      invoiceId,
      assignment.id,
      assignment.complaint.id,
      propertySnapshot,
      input.items
    );
    const amountTotals = calculateTotals(
      totals.subtotalCents,
      settings.taxPercent,
      settings.discountPercent,
      totals.additionalCents,
      cents(input.discount)
    );
    await transaction.invoice.update({
      where: { id: invoiceId },
      data: {
        periodStart: start,
        periodEnd: end,
        currency: settings.currency,
        taxPercent: settings.taxPercent,
        dueAt: new Date(Date.now() + settings.dueDays * 86_400_000),
        ...amountTotals
      }
    });
    await addInvoiceHistory(transaction, {
      organizationId,
      invoiceId,
      actorUserId,
      event: InvoiceVerificationEvent.UPDATED,
      fromStatus: invoice.status,
      toStatus: invoice.status,
      reason: input.remarks
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "COMPLAINT_BILL_UPDATED",
        entityType: "INVOICE",
        entityId: invoiceId,
        changes: { billingMonth: input.billingMonth, ...amountTotals }
      }
    });
    return loadInvoice(transaction, organizationId, invoiceId);
  });
}

export async function submitComplaintBill(
  organizationId: string,
  invoiceId: string,
  actorUserId: string,
  role: RoleCode
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await requireBillCreationPermission(transaction, organizationId, role);
    const invoice = await transaction.invoice.findFirst({
      where: {
        organizationId,
        id: invoiceId,
        source: InvoiceSource.COMPLAINT,
        ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
          ? { createdByUserId: actorUserId }
          : {})
      },
      select: { id: true, status: true, items: { select: { id: true } } }
    });
    if (!invoice) throw new ApiError(404, "BILL_NOT_FOUND", "The bill was not found.");
    if (!isEditableBillStatus(invoice.status)) {
      throw new ApiError(409, "BILL_NOT_SUBMITTABLE", "Only draft bills can be submitted for verification.");
    }
    if (!invoice.items.length) throw new ApiError(400, "BILL_ITEMS_REQUIRED", "Add at least one bill line before submission.");
    await transaction.invoice.update({
      where: { id: invoiceId },
      data: { status: InvoiceStatus.PENDING_VERIFICATION, submittedAt: new Date() }
    });
    await addInvoiceHistory(transaction, {
      organizationId,
      invoiceId,
      actorUserId,
      event: InvoiceVerificationEvent.SUBMITTED,
      fromStatus: invoice.status,
      toStatus: InvoiceStatus.PENDING_VERIFICATION
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "COMPLAINT_BILL_SUBMITTED",
        entityType: "INVOICE",
        entityId: invoiceId,
        changes: { fromStatus: invoice.status, toStatus: InvoiceStatus.PENDING_VERIFICATION }
      }
    });
    return loadInvoice(transaction, organizationId, invoiceId);
  });
}

export async function reviewComplaintBill(
  organizationId: string,
  invoiceId: string,
  actorUserId: string,
  role: RoleCode,
  action: "APPROVE" | "REJECT" | "REQUEST_CORRECTION",
  reason?: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    if (role !== RoleCode.ADMIN) {
      const settings = await settingsFor(transaction, organizationId);
      if (role !== RoleCode.MANAGER || !settings.managerCanVerifyBills) {
        throw new ApiError(403, "BILL_VERIFICATION_FORBIDDEN", "You are not authorized to review bills.");
      }
    }
    await transaction.$queryRaw`
      SELECT id FROM invoices WHERE organization_id = ${organizationId}::uuid
      AND id = ${invoiceId}::uuid FOR UPDATE
    `;
    const invoice = await transaction.invoice.findFirst({
      where: { organizationId, id: invoiceId, source: InvoiceSource.COMPLAINT },
      select: { id: true, status: true, createdByUserId: true }
    });
    if (!invoice) throw new ApiError(404, "BILL_NOT_FOUND", "The bill was not found.");
    if (invoice.status !== InvoiceStatus.PENDING_VERIFICATION) {
      throw new ApiError(409, "BILL_NOT_PENDING", "Only bills pending verification can be reviewed.");
    }
    if (role !== RoleCode.ADMIN && invoice.createdByUserId === actorUserId) {
      throw new ApiError(403, "SELF_APPROVAL_FORBIDDEN", "Bill creators cannot verify their own bills.");
    }
    const nextStatus = action === "APPROVE"
      ? InvoiceStatus.APPROVED
      : action === "REJECT"
        ? InvoiceStatus.REJECTED
        : InvoiceStatus.CORRECTION_REQUIRED;
    await transaction.invoice.update({
      where: { id: invoiceId },
      data: {
        status: nextStatus,
        verifiedByUserId: actorUserId,
        verifiedAt: new Date(),
        ...(action === "APPROVE"
          ? { approvedByUserId: actorUserId, approvedAt: new Date() }
          : {})
      }
    });
    const event = action === "APPROVE"
      ? InvoiceVerificationEvent.APPROVED
      : action === "REJECT"
        ? InvoiceVerificationEvent.REJECTED
        : InvoiceVerificationEvent.CORRECTION_REQUESTED;
    await addInvoiceHistory(transaction, {
      organizationId,
      invoiceId,
      actorUserId,
      event,
      fromStatus: invoice.status,
      toStatus: nextStatus,
      reason
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: `COMPLAINT_BILL_${action}`,
        entityType: "INVOICE",
        entityId: invoiceId,
        changes: { fromStatus: invoice.status, toStatus: nextStatus, reason: reason ?? null }
      }
    });
    return loadInvoice(transaction, organizationId, invoiceId);
  });
}

export async function addComplaintBillAttachments(
  organizationId: string,
  invoiceId: string,
  actorUserId: string,
  role: RoleCode,
  files: Express.Multer.File[]
) {
  if (files.length === 0) {
    throw new ApiError(400, "BILLING_ATTACHMENTS_REQUIRED", "Select at least one supporting attachment.");
  }
  await withOrganizationTransaction(organizationId, async (transaction) => {
    await requireBillCreationPermission(transaction, organizationId, role);
    const invoice = await transaction.invoice.findFirst({
      where: {
        organizationId,
        id: invoiceId,
        source: InvoiceSource.COMPLAINT,
        ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
          ? { createdByUserId: actorUserId }
          : {})
      },
      select: { id: true, status: true, _count: { select: { attachments: true } } }
    });
    if (!invoice) throw new ApiError(404, "BILL_NOT_FOUND", "The bill was not found.");
    if (!isEditableBillStatus(invoice.status)) {
      throw new ApiError(409, "BILL_NOT_EDITABLE", "Supporting attachments can only be added to an editable bill.");
    }
    if (invoice._count.attachments + files.length > 5) {
      throw new ApiError(400, "TOO_MANY_BILLING_ATTACHMENTS", "A bill can include at most five supporting attachments.");
    }
  });
  const stored = await storeBillingAttachments(organizationId, invoiceId, files);
  try {
    return await withOrganizationTransaction(organizationId, async (transaction) => {
      await transaction.$queryRaw`
        SELECT id FROM invoices WHERE organization_id = ${organizationId}::uuid
        AND id = ${invoiceId}::uuid FOR UPDATE
      `;
      await requireBillCreationPermission(transaction, organizationId, role);
      const invoice = await transaction.invoice.findFirst({
        where: {
          organizationId,
          id: invoiceId,
          source: InvoiceSource.COMPLAINT,
          ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
            ? { createdByUserId: actorUserId }
            : {})
        },
        select: { id: true, status: true, _count: { select: { attachments: true } } }
      });
      if (!invoice) throw new ApiError(404, "BILL_NOT_FOUND", "The bill was not found.");
      if (!isEditableBillStatus(invoice.status)) {
        throw new ApiError(409, "BILL_NOT_EDITABLE", "Supporting attachments can only be added to an editable bill.");
      }
      if (invoice._count.attachments + stored.length > 5) {
        throw new ApiError(400, "TOO_MANY_BILLING_ATTACHMENTS", "A bill can include at most five supporting attachments.");
      }
      await transaction.invoiceAttachment.createMany({
        data: stored.map((attachment) => ({
          organizationId,
          invoiceId,
          uploadedByUserId: actorUserId,
          ...attachment
        }))
      });
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId,
          action: "COMPLAINT_BILL_ATTACHMENTS_ADDED",
          entityType: "INVOICE",
          entityId: invoiceId,
          changes: { count: stored.length }
        }
      });
      return transaction.invoiceAttachment.findMany({
        where: { organizationId, invoiceId, storageKey: { in: stored.map(({ storageKey }) => storageKey) } },
        select: { id: true, originalName: true, contentType: true, sizeBytes: true, uploadedByUserId: true, createdAt: true }
      });
    });
  } catch (error) {
    await removeBillingAttachments(stored);
    throw error;
  }
}

export async function getComplaintBillAttachment(
  organizationId: string,
  invoiceId: string,
  attachmentId: string,
  userId: string,
  role: RoleCode
) {
  const attachment = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.invoiceAttachment.findFirst({
      where: {
        id: attachmentId,
        organizationId,
        invoiceId,
        invoice: {
          source: InvoiceSource.COMPLAINT,
          ...(role === RoleCode.WORKER || role === RoleCode.FIELD_WORKER
            ? { createdByUserId: userId }
            : {})
        }
      },
      select: { storageKey: true, originalName: true, contentType: true, sizeBytes: true }
    })
  );
  if (!attachment) throw new ApiError(404, "BILLING_ATTACHMENT_NOT_FOUND", "The invoice attachment was not found.");
  return { ...attachment, bytes: await readBillingAttachment(attachment.storageKey) };
}

export async function listInvoices(organizationId: string, query: InvoiceListQuery) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await refreshOverdueInvoices(transaction, organizationId);
    const monthStart = query.month ? new Date(`${query.month}-01T00:00:00.000Z`) : undefined;
    const monthEnd = monthStart ? new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)) : undefined;
    const search = query.search?.trim();
    return transaction.invoice.findMany({
      where: {
        organizationId,
        ...(query.status ? { status: query.status } : {}),
        ...(monthStart && monthEnd ? { periodStart: { lte: monthEnd }, periodEnd: { gte: monthStart } } : {}),
        ...(query.propertyId
          ? { items: { some: { complaint: { clientProperty: { propertyId: query.propertyId } } } } }
          : {}),
        ...(search
          ? {
              clientProfile: {
                user: {
                  OR: [
                    { displayName: { contains: search, mode: "insensitive" } },
                    { email: { contains: search, mode: "insensitive" } }
                  ]
                }
              }
            }
          : {})
      },
      orderBy: [{ periodStart: "desc" }, { generatedAt: "desc" }],
      include: invoiceInclude
    });
  });
}

export async function getBillingSummary(organizationId: string, month?: string) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await refreshOverdueInvoices(transaction, organizationId);
    const currentMonth = new Date().toISOString().slice(0, 7);
    const selectedMonth = month ?? currentMonth;
    const start = new Date(`${selectedMonth}-01T00:00:00.000Z`);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    const invoices = await transaction.invoice.findMany({
      where: { organizationId, periodStart: { lte: end }, periodEnd: { gte: start } },
      include: {
        adjustments: { select: { type: true, amount: true } },
        payments: { select: { amount: true } }
      }
    });
    const counts = {
      DRAFT: 0,
      PENDING_VERIFICATION: 0,
      APPROVED: 0,
      REJECTED: 0,
      CORRECTION_REQUIRED: 0,
      ISSUED: 0,
      PAID: 0,
      PARTIALLY_PAID: 0,
      OVERDUE: 0,
      VOID: 0
    };
    let totalInvoicedCents = 0;
    let totalPaidCents = 0;
    let outstandingCents = 0;
    for (const invoice of invoices) {
      counts[invoice.status]++;
      if (!isClientVisibleStatus(invoice.status)) continue;
      const adjustments = invoice.adjustments.reduce((sum, adjustment) =>
        sum + (adjustment.type === InvoiceAdjustmentType.CHARGE ? cents(adjustment.amount) : -cents(adjustment.amount)), 0
      );
      const totalDue = cents(invoice.total) + adjustments;
      const paid = invoice.payments.reduce((sum, payment) => sum + cents(payment.amount), 0);
      totalInvoicedCents += totalDue;
      totalPaidCents += paid;
      outstandingCents += Math.max(0, totalDue - paid);
    }
    const settings = await settingsFor(transaction, organizationId);
    return {
      month: selectedMonth,
      currency: settings.currency,
      invoiceCount: invoices.length,
      draftCount: counts.DRAFT,
      pendingVerificationCount: counts.PENDING_VERIFICATION,
      approvedCount: counts.APPROVED,
      issuedCount: counts.ISSUED,
      paidCount: counts.PAID,
      partiallyPaidCount: counts.PARTIALLY_PAID,
      overdueCount: counts.OVERDUE,
      totalInvoiced: decimal(totalInvoicedCents),
      totalPaid: decimal(totalPaidCents),
      outstanding: decimal(outstandingCents)
    };
  });
}

export async function getClientBillingSummary(organizationId: string, userId: string) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await refreshOverdueInvoices(transaction, organizationId);
    const invoices = await transaction.invoice.findMany({
      where: {
        organizationId,
        clientProfile: { userId },
        status: {
          in: [
            InvoiceStatus.ISSUED,
            InvoiceStatus.PAID,
            InvoiceStatus.PARTIALLY_PAID,
            InvoiceStatus.OVERDUE
          ]
        }
      },
      include: {
        payments: { select: { amount: true } },
        adjustments: { select: { type: true, amount: true } }
      }
    });
    let outstandingCents = 0;
    let pendingPayments = 0;
    let paidInvoices = 0;
    for (const invoice of invoices) {
      if (invoice.status === InvoiceStatus.APPROVED) continue;
      const adjustments = invoice.adjustments.reduce((sum, adjustment) =>
        sum + (adjustment.type === InvoiceAdjustmentType.CHARGE ? cents(adjustment.amount) : -cents(adjustment.amount)), 0
      );
      const paid = invoice.payments.reduce((sum, payment) => sum + cents(payment.amount), 0);
      const balance = Math.max(0, cents(invoice.total) + adjustments - paid);
      outstandingCents += balance;
      if (balance > 0) pendingPayments++;
      if (invoice.status === InvoiceStatus.PAID) paidInvoices++;
    }
    const settings = await settingsFor(transaction, organizationId);
    return {
      totalInvoices: invoices.length,
      pendingPayments,
      paidInvoices,
      outstandingAmount: decimal(outstandingCents),
      currency: settings.currency
    };
  });
}

export async function listClientInvoices(
  organizationId: string,
  userId: string,
  query: InvoiceListQuery
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await refreshOverdueInvoices(transaction, organizationId);
    const monthStart = query.month ? new Date(`${query.month}-01T00:00:00.000Z`) : undefined;
    const monthEnd = monthStart ? new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)) : undefined;
    const invoices = await transaction.invoice.findMany({
      where: {
        organizationId,
        clientProfile: { userId },
        status: {
          in: [
            InvoiceStatus.APPROVED,
            InvoiceStatus.ISSUED,
            InvoiceStatus.PAID,
            InvoiceStatus.PARTIALLY_PAID,
            InvoiceStatus.OVERDUE
          ],
          ...(query.status ? { equals: query.status } : {})
        },
        ...(monthStart && monthEnd ? { periodStart: { lte: monthEnd }, periodEnd: { gte: monthStart } } : {})
      },
      orderBy: [{ periodStart: "desc" }, { generatedAt: "desc" }],
      include: invoiceInclude
    });
    return invoices.map(clientSafeInvoice);
  });
}

export async function getInvoiceDetails(
  organizationId: string,
  invoiceId: string,
  clientUserId?: string
) {
  const invoice = await withOrganizationTransaction(organizationId, (transaction) =>
    loadInvoice(transaction, organizationId, invoiceId, clientUserId)
  );
  return clientUserId ? clientSafeInvoice(invoice) : invoice;
}

export async function getInvoicePdf(
  organizationId: string,
  invoiceId: string,
  clientUserId?: string
) {
  const invoice = await withOrganizationTransaction(organizationId, (transaction) =>
    loadInvoice(transaction, organizationId, invoiceId, clientUserId)
  );
  if (invoice.status === InvoiceStatus.DRAFT || invoice.status === InvoiceStatus.VOID) {
    throw new ApiError(409, "INVOICE_NOT_DOWNLOADABLE", "Draft or void invoices cannot be downloaded.");
  }
  return { invoiceNumber: invoice.invoiceNumber, pdf: await renderInvoicePdf(invoicePdfData(invoice)) };
}

export async function issueInvoice(
  organizationId: string,
  actorUserId: string | null,
  invoiceId: string,
  selectedClientProfileId?: string
) {
  const issue = await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM invoices
      WHERE organization_id = ${organizationId}::uuid AND id = ${invoiceId}::uuid
      FOR UPDATE
    `;
    const invoice = await transaction.invoice.findFirst({
      where: { id: invoiceId, organizationId },
      select: {
        id: true,
        source: true,
        clientProfileId: true,
        createdByUserId: true,
        status: true,
        total: true,
        clientProfile: { select: { user: { select: { id: true, email: true, displayName: true } } } },
        complaint: { select: { clientProperty: { select: { clientProfileId: true } } } },
        violationFine: { select: { id: true, violationId: true } }
      }
    });
    if (!invoice) throw new ApiError(404, "INVOICE_NOT_FOUND", "The invoice was not found.");
    const canIssue =
      invoice.source === InvoiceSource.MONTHLY
        ? invoice.status === InvoiceStatus.DRAFT
        : invoice.status === InvoiceStatus.APPROVED &&
          selectedClientProfileId === invoice.clientProfileId &&
          (
            invoice.source === InvoiceSource.COMPLAINT
              ? invoice.complaint?.clientProperty.clientProfileId === invoice.clientProfileId
              : invoice.source === InvoiceSource.VIOLATION_FINE
                ? Boolean(invoice.violationFine)
                : false
          );
    if (!canIssue) {
      throw new ApiError(
        409,
        invoice.source === InvoiceSource.COMPLAINT || invoice.source === InvoiceSource.VIOLATION_FINE
          ? "BILL_NOT_APPROVED_OR_CLIENT_MISMATCH"
          : "INVOICE_ALREADY_FINALIZED",
        invoice.source === InvoiceSource.COMPLAINT
          ? "The bill must be approved and the selected client must match the complaint."
          : invoice.source === InvoiceSource.VIOLATION_FINE
            ? "The fine invoice must be approved and the selected client must match the violation fine."
          : "Only monthly draft invoices can be finalized."
      );
    }
    const previousEmail = await transaction.invoiceEmailLog.findFirst({
      where: { organizationId, invoiceId },
      orderBy: { attempt: "desc" },
      select: { attempt: true, status: true }
    });
    if (
      previousEmail &&
      (
        invoice.source === InvoiceSource.COMPLAINT ||
        invoice.source === InvoiceSource.VIOLATION_FINE ||
        previousEmail.status !== InvoiceEmailStatus.FAILED
      )
    ) {
      throw new ApiError(409, "INVOICE_EMAIL_NOT_RETRYABLE", "An invoice email is already pending or was already delivered.");
    }
    const issuedStatus = cents(invoice.total) === 0 ? InvoiceStatus.PAID : InvoiceStatus.ISSUED;
    await transaction.invoice.update({
      where: { id: invoiceId },
      data: { status: issuedStatus, issuedAt: new Date(), issuedByUserId: actorUserId }
    });
    if (invoice.source === InvoiceSource.COMPLAINT) {
      if (!actorUserId && !invoice.createdByUserId) {
        throw new ApiError(409, "INVOICE_ISSUER_REQUIRED", "A bill must have an authorized issuer.");
      }
      await addInvoiceHistory(transaction, {
        organizationId,
        invoiceId,
        actorUserId: actorUserId ?? invoice.createdByUserId!,
        event: InvoiceVerificationEvent.ISSUED,
        fromStatus: InvoiceStatus.APPROVED,
        toStatus: issuedStatus
      });
    }
    if (invoice.source === InvoiceSource.VIOLATION_FINE) {
      await addInvoiceHistory(transaction, {
        organizationId,
        invoiceId,
        actorUserId: actorUserId ?? invoice.createdByUserId!,
        event: InvoiceVerificationEvent.ISSUED,
        fromStatus: InvoiceStatus.APPROVED,
        toStatus: issuedStatus
      });
    }
    await transaction.notification.create({
      data: {
        organizationId,
        recipientUserId: invoice.clientProfile.user.id,
        type: NotificationType.INVOICE_ISSUED,
        title: "Your maintenance invoice is approved",
        body: "An approved maintenance invoice is available in My Bills & Invoices.",
        resourceType: "INVOICE",
        resourceId: invoice.id
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "INVOICE_ISSUED",
        entityType: "INVOICE",
        entityId: invoice.id,
        changes: { status: issuedStatus }
      }
    });
    const emailLog = await transaction.invoiceEmailLog.create({
      data: {
        organizationId,
        invoiceId,
        attempt: (previousEmail?.attempt ?? 0) + 1,
        recipient: invoice.clientProfile.user.email
      },
      select: { attempt: true }
    });
    return {
      recipient: invoice.clientProfile.user.email,
      attempt: emailLog.attempt,
      status: issuedStatus,
      source: invoice.source
    };
  });
  const emailStatus = await sendEmailAttempt(
    organizationId,
    invoiceId,
    issue.recipient,
    issue.attempt,
    actorUserId
  );
  const reconciledStatus = issue.source === InvoiceSource.COMPLAINT
    ? await reconcileComplaintInvoiceDelivery(organizationId, invoiceId, actorUserId, emailStatus)
    : issue.source === InvoiceSource.VIOLATION_FINE && emailStatus === InvoiceEmailStatus.FAILED
      ? await withOrganizationTransaction(organizationId, async (transaction) => {
          await transaction.invoice.update({
            where: { id: invoiceId },
            data: { status: InvoiceStatus.APPROVED, issuedAt: null, issuedByUserId: null }
          });
          return InvoiceStatus.APPROVED;
        })
    : null;
  return { id: invoiceId, status: reconciledStatus ?? issue.status, emailStatus };
}

export async function resendInvoiceEmail(
  organizationId: string,
  invoiceId: string,
  actorUserId: string | null = null,
  confirmResend = false
) {
  const email = await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM invoices
      WHERE organization_id = ${organizationId}::uuid AND id = ${invoiceId}::uuid
      FOR UPDATE
    `;
    const recipient = await invoiceEmailRecipient(transaction, invoiceId, organizationId);
    const previous = await transaction.invoiceEmailLog.findFirst({
      where: { organizationId, invoiceId },
      orderBy: { attempt: "desc" },
      select: { attempt: true, status: true }
    });
    if (
      previous &&
      previous.status !== InvoiceEmailStatus.FAILED &&
      !(previous.status === InvoiceEmailStatus.SENT && confirmResend)
    ) {
      throw new ApiError(
        409,
        "INVOICE_EMAIL_NOT_RETRYABLE",
        previous.status === InvoiceEmailStatus.SENT
          ? "Confirm an authorized resend to send this invoice again."
          : "An invoice email delivery attempt is already pending."
      );
    }
    const attempt = (previous?.attempt ?? 0) + 1;
    await transaction.invoiceEmailLog.create({
      data: { organizationId, invoiceId, attempt, recipient }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: previous?.status === InvoiceEmailStatus.SENT
          ? "INVOICE_EMAIL_RESEND_CONFIRMED"
          : "INVOICE_EMAIL_RETRY_REQUESTED",
        entityType: "INVOICE",
        entityId: invoiceId,
        changes: { attempt }
      }
    });
    return { recipient, attempt };
  });
  const status = await sendEmailAttempt(organizationId, invoiceId, email.recipient, email.attempt, actorUserId);
  const complaintStatus = await reconcileComplaintInvoiceDelivery(organizationId, invoiceId, actorUserId, status);
  const reconciledStatus = complaintStatus ?? await withOrganizationTransaction(organizationId, async (transaction) => {
    const invoice = await transaction.invoice.findFirst({
      where: { organizationId, id: invoiceId, source: InvoiceSource.VIOLATION_FINE },
      select: { status: true }
    });
    if (!invoice) return null;
    if (status === InvoiceEmailStatus.FAILED) {
      await transaction.invoice.update({
        where: { id: invoiceId },
        data: { status: InvoiceStatus.APPROVED, issuedAt: null, issuedByUserId: null }
      });
      return InvoiceStatus.APPROVED;
    }
    return invoice.status;
  });
  return {
    attempt: email.attempt,
    status,
    invoiceStatus: reconciledStatus
  };
}

export async function createInvoiceAdjustment(
  organizationId: string,
  actorUserId: string,
  invoiceId: string,
  input: { type: "CHARGE" | "CREDIT"; amount: number; reason: string }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM invoices
      WHERE organization_id = ${organizationId}::uuid AND id = ${invoiceId}::uuid
      FOR UPDATE
    `;
    const invoice = await transaction.invoice.findFirst({
      where: { id: invoiceId, organizationId },
      include: { adjustments: { select: { type: true, amount: true } }, payments: { select: { amount: true } } }
    });
    if (!invoice) throw new ApiError(404, "INVOICE_NOT_FOUND", "The invoice was not found.");
    if (
      invoice.status === InvoiceStatus.VOID ||
      (invoice.status === InvoiceStatus.PAID && input.type === "CHARGE")
    ) {
      throw new ApiError(409, "INVOICE_ADJUSTMENT_NOT_ALLOWED", "This invoice cannot be adjusted in its current status.");
    }
    const amountCents = cents(input.amount);
    const amount = decimal(amountCents);
    const adjustment = await transaction.invoiceAdjustment.create({
      data: {
        organizationId,
        invoiceId,
        actorUserId,
        type: input.type,
        amount,
        reason: input.reason
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "INVOICE_ADJUSTED",
        entityType: "INVOICE",
        entityId: invoiceId,
        changes: { adjustmentId: adjustment.id, type: input.type, amount, reason: input.reason }
      }
    });
    if (invoice.status === InvoiceStatus.DRAFT) {
      const allAdjustments = [...invoice.adjustments, { type: input.type, amount }];
      const charges = allAdjustments
        .filter((entry) => entry.type === InvoiceAdjustmentType.CHARGE)
        .reduce((sum, entry) => sum + cents(entry.amount), 0);
      const credits = allAdjustments
        .filter((entry) => entry.type === InvoiceAdjustmentType.CREDIT)
        .reduce((sum, entry) => sum + cents(entry.amount), 0);
      const totals = calculateTotals(
        cents(invoice.subtotal),
        invoice.taxPercent,
        (await settingsFor(transaction, organizationId)).discountPercent,
        charges,
        credits
      );
      await transaction.invoice.update({ where: { id: invoiceId }, data: totals });
    } else {
      const netAdjustments = invoice.adjustments.reduce((sum, entry) =>
        sum + (entry.type === InvoiceAdjustmentType.CHARGE ? cents(entry.amount) : -cents(entry.amount)), 0
      ) + (input.type === "CHARGE" ? amountCents : -amountCents);
      const totalDue = cents(invoice.total) + netAdjustments;
      const totalPaid = invoice.payments.reduce((sum, payment) => sum + cents(payment.amount), 0);
      if ((input.type === "CHARGE" && totalDue < totalPaid) || totalDue < 0) {
        throw new ApiError(409, "ADJUSTMENT_EXCEEDS_BALANCE", "The adjustment cannot reduce the balance below payments already recorded.");
      }
    }
    return adjustment;
  });
}

export async function recordInvoicePayment(
  organizationId: string,
  actorUserId: string,
  invoiceId: string,
  input: {
    amount: number;
    reference?: string;
    paymentMethod?: "CASH" | "BANK_TRANSFER" | "CARD" | "CHECK" | "ONLINE" | "OTHER";
    receiptNumber?: string;
    receivedAt?: string;
  }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM invoices
      WHERE organization_id = ${organizationId}::uuid AND id = ${invoiceId}::uuid
      FOR UPDATE
    `;
    const invoice = await transaction.invoice.findFirst({
      where: { id: invoiceId, organizationId },
      include: { adjustments: { select: { type: true, amount: true } }, payments: { select: { amount: true } } }
    });
    if (!invoice) throw new ApiError(404, "INVOICE_NOT_FOUND", "The invoice was not found.");
    if (invoice.status === InvoiceStatus.DRAFT || invoice.status === InvoiceStatus.VOID) {
      throw new ApiError(409, "INVOICE_NOT_PAYABLE", "Draft or void invoices cannot receive payments.");
    }
    const adjustmentTotal = invoice.adjustments.reduce((sum, adjustment) =>
      sum + (adjustment.type === InvoiceAdjustmentType.CHARGE ? cents(adjustment.amount) : -cents(adjustment.amount)), 0
    );
    const totalDue = cents(invoice.total) + adjustmentTotal;
    const paid = invoice.payments.reduce((sum, payment) => sum + cents(payment.amount), 0);
    const paymentCents = cents(input.amount);
    if (paid + paymentCents > totalDue) {
      throw new ApiError(400, "PAYMENT_EXCEEDS_BALANCE", "The payment is greater than the outstanding invoice balance.");
    }
    if (input.receiptNumber) {
      const existingReceipt = await transaction.paymentRecord.findFirst({
        where: { organizationId, receiptNumber: input.receiptNumber },
        select: { id: true }
      });
      if (existingReceipt) {
        throw new ApiError(409, "RECEIPT_NUMBER_EXISTS", "A payment receipt with this number already exists.");
      }
    }
    const payment = await transaction.paymentRecord.create({
      data: {
        organizationId,
        invoiceId,
        recordedByUserId: actorUserId,
        amount: decimal(paymentCents),
        reference: input.reference || null,
        paymentMethod: input.paymentMethod ?? "OTHER",
        receiptNumber: input.receiptNumber || null,
        ...(input.receivedAt ? { receivedAt: new Date(input.receivedAt) } : {})
      }
    });
    const totalPaid = paid + paymentCents;
    const status = totalPaid >= totalDue
      ? InvoiceStatus.PAID
      : invoice.dueAt < new Date()
        ? InvoiceStatus.OVERDUE
        : InvoiceStatus.PARTIALLY_PAID;
    await transaction.invoice.update({ where: { id: invoiceId }, data: { status } });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "INVOICE_PAYMENT_RECORDED",
        entityType: "INVOICE",
        entityId: invoiceId,
        changes: {
          paymentId: payment.id,
          amount: decimal(paymentCents),
          reference: input.reference ?? null,
          paymentMethod: input.paymentMethod ?? "OTHER",
          receiptNumber: input.receiptNumber ?? null
        }
      }
    });
    return { payment, status, balance: decimal(totalDue - totalPaid) };
  });
}

export async function createMonthlyInvoicesForOrganization(
  organizationId: string,
  currentDate = new Date()
) {
  const settings = await withOrganizationTransaction(organizationId, (transaction) =>
    settingsFor(transaction, organizationId)
  );
  if (!settings.autoIssue) return { skipped: "AUTO_BILLING_DISABLED" as const };
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: settings.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(currentDate);
  const part = (type: string) => dateParts.find((item) => item.type === type)?.value ?? "";
  const year = Number(part("year"));
  const month = Number(part("month"));
  const day = Number(part("day"));
  const expectedDay = Math.min(settings.billingDay, new Date(Date.UTC(year, month, 0)).getUTCDate());
  if (day !== expectedDay) return { skipped: "NOT_BILLING_DAY" as const };
  const periodStart = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
  const periodEnd = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const periodStartDate = new Date(`${periodStart}T00:00:00.000Z`);
  const periodEndDate = new Date(`${periodEnd}T00:00:00.000Z`);
  const result = await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT true AS locked
      FROM (SELECT pg_advisory_xact_lock(hashtext(${organizationId}), hashtext(${periodStart}))) AS billing_lock
    `;
    const existing = await transaction.billingJobRun.findUnique({
      where: {
        organizationId_periodStart_periodEnd: {
          organizationId,
          periodStart: periodStartDate,
          periodEnd: periodEndDate
        }
      }
    });
    if (existing?.status === "COMPLETED") return { alreadyRun: true, invoiceIds: [] as string[] };
    if (
      existing?.status === "RUNNING" &&
      existing.startedAt.getTime() > Date.now() - 30 * 60_000
    ) {
      return { alreadyRun: true, invoiceIds: [] as string[] };
    }
    const run = existing
      ? await transaction.billingJobRun.update({
          where: { id: existing.id },
          data: { status: "RUNNING", attempts: { increment: 1 }, lastError: null, startedAt: new Date() }
        })
      : await transaction.billingJobRun.create({
          data: { organizationId, periodStart: periodStartDate, periodEnd: periodEndDate }
        });
    return { alreadyRun: false, runId: run.id };
  });
  if ("alreadyRun" in result && result.alreadyRun) return { skipped: "ALREADY_COMPLETED" as const };
  const runId = "runId" in result ? result.runId : "";
  try {
    const generated = await generateInvoiceDrafts(organizationId, periodStart, periodEnd);
    await withOrganizationTransaction(organizationId, async (transaction) => {
      await transaction.billingJobRun.update({
        where: { id: runId },
        data: { status: "COMPLETED", completedAt: new Date(), lastError: null }
      });
    });
    return {
      created: generated.created,
      regenerated: generated.regenerated,
      skippedFinalized: generated.skippedFinalized,
      invoiceIds: generated.invoiceIds
    };
  } catch (error) {
    await withOrganizationTransaction(organizationId, async (transaction) => {
      await transaction.billingJobRun.update({
        where: { id: runId },
        data: {
          status: "FAILED",
          lastError: error instanceof Error ? error.message.slice(0, 500) : "Unknown billing failure."
        }
      });
    });
    throw error;
  }
}

export async function getInvoiceEmailStatus(organizationId: string, invoiceId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.invoiceEmailLog.findMany({
      where: { organizationId, invoiceId },
      orderBy: { attempt: "desc" },
      select: { attempt: true, status: true, recipient: true, error: true, attemptedAt: true, sentAt: true }
    })
  );
}
