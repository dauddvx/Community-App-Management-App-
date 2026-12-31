import { z } from "zod";

const emptyObject = z.object({});
const emptyBody = emptyObject.optional().default({});
const employeeIdParams = z.object({ employeeId: z.string().uuid() });
const violationIdParams = z.object({ violationId: z.string().uuid() });
const email = z.string().trim().email().max(320).transform((value) => value.toLowerCase());
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const dateTime = z.string().datetime({ offset: true });

export const employeeListSchema = z.object({
  params: emptyObject,
  query: z.object({
    search: z.string().trim().max(120).optional(),
    status: z.enum(["ACTIVE", "INVITED", "INVITATION_REVOKED", "SUSPENDED"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  }),
  body: emptyBody
});

export const adminClientListSchema = z.object({
  params: emptyObject,
  query: z.object({
    search: z.string().trim().max(120).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  }),
  body: emptyBody
});

export const createEmployeeSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    role: z.enum(["ADMIN", "MANAGER", "WORKER", "FIELD_WORKER"]).default("WORKER"),
    email,
    displayName: z.string().trim().min(1).max(160),
    phone: optionalText(32),
    jobTitle: optionalText(100),
    department: optionalText(100)
  })
});

export const updateEmployeeProfileSchema = z.object({
  params: employeeIdParams,
  query: emptyObject,
  body: z.object({
    displayName: z.string().trim().min(1).max(160).optional(),
    phone: optionalText(32),
    jobTitle: optionalText(100),
    department: optionalText(100)
  }).refine((body) => Object.keys(body).length > 0, "At least one profile field must be provided.")
});

export const updateEmployeeRoleSchema = z.object({
  params: employeeIdParams,
  query: emptyObject,
  body: z.object({
    role: z.enum(["ADMIN", "MANAGER", "WORKER", "FIELD_WORKER"])
  })
});

export const updateEmployeeStatusSchema = z.object({
  params: employeeIdParams,
  query: emptyObject,
  body: z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]) })
});

export const employeeIdSchema = z.object({
  params: employeeIdParams,
  query: emptyObject,
  body: emptyBody
});

export const taskRemarkSchema = z.object({
  params: z.object({ assignmentId: z.string().uuid() }),
  query: emptyObject,
  body: z.object({ note: z.string().trim().min(2).max(2000) })
});

export const adminViolationListSchema = z.object({
  params: emptyObject,
  query: z.object({
    search: z.string().trim().max(120).optional(),
    status: z.enum([
      "REPORTED", "UNDER_REVIEW", "WARNING_ISSUED", "ACTION_REQUIRED", "RESOLVED", "CLOSED"
    ]).optional(),
    categoryId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  }),
  body: emptyBody
});

export const violationCategoryListSchema = z.object({
  params: emptyObject,
  query: z.object({ includeInactive: z.enum(["true", "false"]).optional() }),
  body: emptyBody
});

export const createViolationCategorySchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    name: z.string().trim().min(2).max(120),
    description: optionalText(500)
  })
});

export const updateViolationCategorySchema = z.object({
  params: z.object({ categoryId: z.string().uuid() }),
  query: emptyObject,
  body: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    description: optionalText(500),
    isActive: z.boolean().optional()
  }).refine((body) => Object.keys(body).length > 0, "At least one category field must be provided.")
});

export const clientViolationListSchema = z.object({
  params: emptyObject,
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  }),
  body: emptyBody
});

const violationReportBody = z.object({
  clientPropertyId: z.string().uuid(),
  categoryId: z.string().uuid(),
  title: z.string().trim().min(5).max(180),
  description: z.string().trim().min(10).max(10_000),
  locationDescription: z.string().trim().min(2).max(250),
  occurredAt: dateTime,
  reporterRemarks: optionalText(2000)
});

export const violationOptionsSchema = z.object({
  params: emptyObject,
  query: z.object({ search: z.string().trim().max(120).optional() }),
  body: emptyBody
});

export const fieldWorkerViolationListSchema = z.object({
  params: emptyObject,
  query: z.object({
    status: z.enum([
      "REPORTED", "UNDER_REVIEW", "WARNING_ISSUED", "ACTION_REQUIRED", "RESOLVED", "CLOSED"
    ]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  }),
  body: emptyBody
});

export const violationReportSchema = z.object({
  params: emptyObject,
  query: z.object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
  }).refine(
    (query) => !query.startDate || !query.endDate || query.startDate <= query.endDate,
    "Start date must be before or equal to end date."
  ),
  body: emptyBody
});

export const createViolationSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: violationReportBody.extend({
    dueAt: dateTime.optional(),
    allowClientResponse: z.preprocess(
      (value) => value === "true" ? true : value === "false" ? false : value,
      z.boolean().default(false)
    )
  })
});

export const fieldWorkerCreateViolationSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: violationReportBody
});

export const violationIdSchema = z.object({
  params: violationIdParams,
  query: emptyObject,
  body: emptyBody
});

export const updateViolationStatusSchema = z.object({
  params: violationIdParams,
  query: emptyObject,
  body: z.object({
    status: z.enum(["UNDER_REVIEW", "WARNING_ISSUED", "ACTION_REQUIRED", "RESOLVED", "CLOSED"]),
    note: z.string().trim().max(2000).optional(),
    dueAt: dateTime.optional()
  })
});

export const violationRemarkSchema = z.object({
  params: violationIdParams,
  query: emptyObject,
  body: z.object({ note: z.string().trim().min(2).max(4000) })
});

export const violationResponseSchema = z.object({
  params: violationIdParams,
  query: emptyObject,
  body: z.object({ response: z.string().trim().min(2).max(4000) })
});

export const submitViolationAppealSchema = z.object({
  params: violationIdParams,
  query: emptyObject,
  body: z.object({
    reason: z.string().trim().min(10).max(10_000)
  })
});

export const appealIdParams = z.object({
  violationId: z.string().uuid(),
  appealId: z.string().uuid()
});

export const reviewViolationAppealSchema = z.object({
  params: appealIdParams,
  query: emptyObject,
  body: z.object({
    status: z.enum(["UNDER_REVIEW", "ACCEPTED", "REJECTED"]),
    reviewNote: z.string().trim().max(4000).optional()
  }).refine(
    (body) => body.status !== "ACCEPTED" && body.status !== "REJECTED" ||
      Boolean(body.reviewNote?.trim()),
    "A decision note is required."
  )
});

export const issueViolationWarningSchema = z.object({
  params: violationIdParams,
  query: emptyObject,
  body: z.object({
    title: z.string().trim().min(3).max(180),
    noticeText: z.string().trim().min(10).max(10_000),
    dueAt: dateTime.optional()
  })
});

export const acknowledgeViolationWarningSchema = z.object({
  params: z.object({
    violationId: z.string().uuid(),
    warningId: z.string().uuid()
  }),
  query: emptyObject,
  body: emptyBody
});

export const proposeViolationFineSchema = z.object({
  params: violationIdParams,
  query: emptyObject,
  body: z.object({
    amount: z.coerce.number().finite().positive().max(100_000_000),
    currency: z.string().trim().length(3).transform((value) => value.toUpperCase()).default("PKR"),
    reason: z.string().trim().min(10).max(10_000),
    dueAt: dateTime.optional()
  })
});

export const decideViolationFineSchema = z.object({
  params: z.object({
    violationId: z.string().uuid(),
    fineId: z.string().uuid()
  }),
  query: emptyObject,
  body: z.object({
    decision: z.enum(["APPROVE", "REJECT"]),
    rejectionReason: z.string().trim().min(2).max(2000).optional()
  }).refine(
    (body) => body.decision !== "REJECT" || Boolean(body.rejectionReason),
    "A rejection reason is required."
  )
});

export const violationAttachmentSchema = z.object({
  params: z.object({
    violationId: z.string().uuid(),
    attachmentId: z.string().uuid()
  }),
  query: emptyObject,
  body: emptyBody
});

export type EmployeeListQuery = z.infer<typeof employeeListSchema>["query"];
export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>["body"];
export type UpdateEmployeeProfileInput = z.infer<typeof updateEmployeeProfileSchema>["body"];
export type UpdateEmployeeRoleInput = z.infer<typeof updateEmployeeRoleSchema>["body"];
export type CreateViolationInput = z.infer<typeof createViolationSchema>["body"];
export type FieldWorkerCreateViolationInput = z.infer<typeof fieldWorkerCreateViolationSchema>["body"];
export type ViolationCategoryInput = z.infer<typeof createViolationCategorySchema>["body"];
export type ViolationCategoryUpdate = z.infer<typeof updateViolationCategorySchema>["body"];
export type AdminViolationListQuery = z.infer<typeof adminViolationListSchema>["query"];
export type ClientViolationListQuery = z.infer<typeof clientViolationListSchema>["query"];
export type UpdateViolationStatusInput = z.infer<typeof updateViolationStatusSchema>["body"];
