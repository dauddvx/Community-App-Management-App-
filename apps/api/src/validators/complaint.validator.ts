import { z } from "zod";

const emptyObject = z.object({});
const emptyBody = emptyObject.optional().default({});
const complaintIdParams = z.object({ complaintId: z.string().uuid() });

export const complaintListSchema = z.object({
  params: emptyObject,
  query: z.object({
    search: z.string().trim().max(120).optional(),
    categoryId: z.string().uuid().optional(),
    status: z.enum([
      "SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED",
      "VERIFIED", "CLOSED", "REOPENED", "REJECTED"
    ]).optional(),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
    from: z.string().date().optional(),
    to: z.string().date().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  }).superRefine((query, context) => {
    if (query.from && query.to && query.from > query.to) {
      context.addIssue({
        code: "custom",
        path: ["from"],
        message: "The start date must not be after the end date."
      });
    }
  }),
  body: emptyBody
});

export const staffTaskListSchema = z.object({
  params: emptyObject,
  query: z.object({
    includeCompleted: z.enum(["true", "false"]).default("false"),
    status: z.enum(["ASSIGNED", "ACCEPTED", "IN_PROGRESS", "COMPLETED"]).optional(),
    search: z.string().trim().max(120).optional(),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  }),
  body: emptyBody
});

export const createComplaintSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    propertyId: z.string().uuid(),
    categoryId: z.string().uuid(),
    title: z.string().trim().min(5).max(180),
    description: z.string().trim().min(10).max(10_000),
    priority: z.enum(["LOW", "NORMAL", "HIGH"]).default("NORMAL")
  })
});

export const complaintIdSchema = z.object({
  params: complaintIdParams,
  query: emptyObject,
  body: emptyBody
});

export const assignmentIdSchema = z.object({
  params: z.object({ assignmentId: z.string().uuid() }),
  query: emptyObject,
  body: emptyBody
});

export const taskEvidenceUploadSchema = z.object({
  params: z.object({ assignmentId: z.string().uuid() }),
  query: emptyObject,
  body: z.object({
    kind: z.enum(["BEFORE_MAINTENANCE", "AFTER_MAINTENANCE"])
  })
});

export const maintenanceEvidencePolicySchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    requireBeforeMaintenancePhoto: z.boolean().optional(),
    requireAfterMaintenancePhoto: z.boolean().optional()
  }).refine((body) => Object.keys(body).length > 0, "At least one evidence requirement must be provided.")
});

export const complaintAttachmentSchema = z.object({
  params: z.object({
    complaintId: z.string().uuid(),
    attachmentId: z.string().uuid()
  }),
  query: emptyObject,
  body: emptyBody
});

export const assignComplaintSchema = z.object({
  params: complaintIdParams,
  query: emptyObject,
  body: z.object({
    employeeProfileId: z.string().uuid(),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
    instructions: z.string().trim().max(2000).optional(),
    dueAt: z.string().datetime({ offset: true }).optional()
  })
});

export const changeComplaintPrioritySchema = z.object({
  params: complaintIdParams,
  query: emptyObject,
  body: z.object({ priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]) })
});

export const changeComplaintStatusSchema = z.object({
  params: complaintIdParams,
  query: emptyObject,
  body: z.object({
    status: z.enum(["UNDER_REVIEW", "REJECTED", "CLOSED", "REOPENED"])
  })
});

export const addComplaintRemarkSchema = z.object({
  params: complaintIdParams,
  query: emptyObject,
  body: z.object({ body: z.string().trim().min(2).max(4000) })
});

export type ComplaintListQuery = z.infer<typeof complaintListSchema>["query"];
export type CreateComplaintInput = z.infer<typeof createComplaintSchema>["body"];
export type AssignComplaintInput = z.infer<typeof assignComplaintSchema>["body"];
export type ChangeComplaintPriorityInput = z.infer<typeof changeComplaintPrioritySchema>["body"];
export type ChangeComplaintStatusInput = z.infer<typeof changeComplaintStatusSchema>["body"];
export type AddComplaintRemarkInput = z.infer<typeof addComplaintRemarkSchema>["body"];
