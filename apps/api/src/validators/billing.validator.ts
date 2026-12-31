import { z } from "zod";

const emptyObject = z.object({});
const emptyBody = emptyObject.optional().default({});
const invoiceIdParams = z.object({ invoiceId: z.string().uuid() });
const periodRange = z.object({
  periodStart: z.string().date(),
  periodEnd: z.string().date()
}).refine(({ periodStart, periodEnd }) => periodStart <= periodEnd, {
  message: "Period end must be on or after period start."
});
const money = z.number().finite().min(0).max(999_999_999.99)
  .refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-7, "Use no more than two decimal places.");
const servicePrice = money.refine((value) => value > 0, "Service price must be greater than zero.");
const billItem = z.object({
  chargeType: z.enum(["SERVICE", "LABOUR", "MATERIAL", "ADDITIONAL"]),
  description: z.string().trim().min(1).max(500),
  category: z.string().trim().max(100).optional(),
  quantity: z.number().int().min(1).max(1000),
  unitPrice: servicePrice,
  maintenanceServiceId: z.string().uuid().optional()
}).refine((item) => item.chargeType !== "SERVICE" || Boolean(item.maintenanceServiceId), {
  message: "Select a configured maintenance service for service charge lines."
});
const billContent = z.object({
  billingMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  discount: money.default(0),
  remarks: z.string().trim().max(2000).optional(),
  items: z.array(billItem).min(1).max(50)
});

export const serviceListSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: emptyBody
});

export const createServiceSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    category: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(500).optional(),
    unitPrice: servicePrice
  })
});

export const updateServiceSchema = z.object({
  params: z.object({ serviceId: z.string().uuid() }),
  query: emptyObject,
  body: z.object({
    category: z.string().trim().min(1).max(100).optional(),
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    unitPrice: servicePrice.optional(),
    isActive: z.boolean().optional()
  }).refine((body) => Object.keys(body).length > 0, "At least one service field must be provided.")
});

export const updateBillingSettingsSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    currency: z.string().trim().length(3).regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).optional(),
    contactEmail: z.string().trim().email().max(320).nullable().optional(),
    contactPhone: z.string().trim().max(32).nullable().optional(),
    organizationAddress: z.string().trim().max(500).nullable().optional(),
    taxPercent: z.number().finite().min(0).max(100).optional(),
    discountPercent: z.number().finite().min(0).max(100).optional(),
    dueDays: z.number().int().min(1).max(365).optional(),
    billingDay: z.number().int().min(1).max(31).optional(),
    timeZone: z.string().trim().min(1).max(80).optional(),
    autoIssue: z.boolean().optional(),
    managerCanCreateBills: z.boolean().optional(),
    managerCanVerifyBills: z.boolean().optional(),
    managerCanSendInvoices: z.boolean().optional(),
    fieldWorkerCanCreateBills: z.boolean().optional()
  }).refine((body) => Object.keys(body).length > 0, "At least one billing setting must be provided.")
});

export const generateInvoicesSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: periodRange
});

export const completedWorkSchema = z.object({
  params: z.object({ complaintId: z.string().uuid() }),
  query: emptyObject,
  body: z.object({
    billable: z.boolean(),
    maintenanceServiceId: z.string().uuid().optional(),
    quantity: z.number().int().min(1).max(1000).default(1)
  }).refine((body) => !body.billable || Boolean(body.maintenanceServiceId), {
    message: "Choose a maintenance service for billable work."
  })
});

export const invoiceListSchema = z.object({
  params: emptyObject,
  query: z.object({
    status: z.enum(["DRAFT", "ISSUED", "PAID", "PARTIALLY_PAID", "OVERDUE", "VOID"]).optional(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    search: z.string().trim().max(120).optional(),
    propertyId: z.string().uuid().optional()
  }),
  body: emptyBody
});

export const billingSummarySchema = z.object({
  params: emptyObject,
  query: z.object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional()
  }),
  body: emptyBody
});

export const invoiceIdSchema = z.object({
  params: invoiceIdParams,
  query: emptyObject,
  body: emptyBody
});

export const violationFineInvoiceSchema = z.object({
  params: z.object({
    violationId: z.string().uuid(),
    fineId: z.string().uuid()
  }),
  query: emptyObject,
  body: emptyBody
});

export const invoiceAttachmentIdSchema = z.object({
  params: invoiceIdParams.extend({ attachmentId: z.string().uuid() }),
  query: emptyObject,
  body: emptyBody
});

export const billListSchema = z.object({
  params: emptyObject,
  query: z.object({
    status: z.enum([
      "DRAFT",
      "PENDING_VERIFICATION",
      "APPROVED",
      "REJECTED",
      "CORRECTION_REQUIRED",
      "ISSUED",
      "PAID",
      "PARTIALLY_PAID",
      "OVERDUE",
      "VOID"
    ]).optional(),
    complaintId: z.string().uuid().optional(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    search: z.string().trim().max(120).optional()
  }),
  body: emptyBody
});

export const complaintBillCreateSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: billContent.extend({
    complaintId: z.string().uuid(),
    taskAssignmentId: z.string().uuid(),
    submitForVerification: z.boolean().default(false)
  })
});

export const complaintBillUpdateSchema = z.object({
  params: invoiceIdParams,
  query: emptyObject,
  body: billContent
});

export const billReviewSchema = z.object({
  params: invoiceIdParams,
  query: emptyObject,
  body: z.object({
    action: z.enum(["APPROVE", "REJECT", "REQUEST_CORRECTION"]),
    reason: z.string().trim().max(500).optional()
  }).refine(
    ({ action, reason }) => action === "APPROVE" || Boolean(reason?.length),
    "A reason is required to reject a bill or request a correction."
  )
});

export const billIssueSchema = z.object({
  params: invoiceIdParams,
  query: emptyObject,
  body: z.object({ clientProfileId: z.string().uuid() })
});

export const invoiceEmailResendSchema = z.object({
  params: invoiceIdParams,
  query: emptyObject,
  body: z.object({ confirmResend: z.boolean().default(false) })
});

export const invoiceAdjustmentSchema = z.object({
  params: invoiceIdParams,
  query: emptyObject,
  body: z.object({
    type: z.enum(["CHARGE", "CREDIT"]),
    amount: money.refine((value) => value > 0, "Adjustment must be greater than zero."),
    reason: z.string().trim().min(2).max(500)
  })
});

export const invoicePaymentSchema = z.object({
  params: invoiceIdParams,
  query: emptyObject,
  body: z.object({
    amount: money.refine((value) => value > 0, "Payment must be greater than zero."),
    reference: z.string().trim().max(120).optional(),
    paymentMethod: z.enum(["CASH", "BANK_TRANSFER", "CARD", "CHECK", "ONLINE", "OTHER"]).default("OTHER"),
    receiptNumber: z.string().trim().max(40).optional(),
    receivedAt: z.string().datetime({ offset: true }).optional()
  })
});

export type CreateServiceInput = z.infer<typeof createServiceSchema>["body"];
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>["body"];
export type UpdateBillingSettingsInput = z.infer<typeof updateBillingSettingsSchema>["body"];
export type InvoiceListQuery = z.infer<typeof invoiceListSchema>["query"];
export type ComplaintBillInput = z.infer<typeof complaintBillCreateSchema>["body"];
export type ComplaintBillUpdateInput = z.infer<typeof complaintBillUpdateSchema>["body"];
