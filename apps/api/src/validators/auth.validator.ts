import { z } from "zod";

const organizationSlug = z.string().trim().min(1).max(80)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i)
  .transform((value) => value.toLowerCase());
const email = z.string().trim().email().max(320).transform((value) => value.toLowerCase());
const password = z.string().min(12).refine(
  (value) => Buffer.byteLength(value, "utf8") <= 72,
  "Password must not exceed 72 UTF-8 bytes."
);
const loginPassword = z.string().min(1).refine(
  (value) => Buffer.byteLength(value, "utf8") <= 72,
  "Password must not exceed 72 UTF-8 bytes."
);
const actionToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const username = z.string().trim().min(3).max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  .transform((value) => value.toLowerCase());
const emptyObject = z.object({});

export const registerClientSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    email,
    password,
    displayName: z.string().trim().min(1).max(160),
    phone: z.string().trim().min(3).max(32),
    propertyType: z.enum(["RESIDENTIAL", "COMMERCIAL", "MIXED_USE"]),
    propertyCode: z.string().trim().min(1).max(40)
  })
});

export const loginSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    organizationSlug,
    email: z.string().trim().min(1).max(320).transform((value) => value.toLowerCase()),
    password: loginPassword
  })
});

export const updateCurrentProfileSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    displayName: z.string().trim().min(1).max(160).optional(),
    username: username.nullable().optional(),
    phone: z.string().trim().max(32).nullable().optional()
  }).refine((body) => Object.keys(body).length > 0, "At least one profile field must be provided.")
});

export const changeCurrentPasswordSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    currentPassword: loginPassword,
    newPassword: password
  })
});

export const requestEmailChangeSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({
    email,
    currentPassword: loginPassword
  })
});

export const verifyEmailChangeSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({ organizationSlug, token: actionToken })
});

export const emailActionSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({ organizationSlug, email })
});

export const activateAccountSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({ organizationSlug, token: actionToken, password: password.optional() })
});

export const resetPasswordSchema = z.object({
  params: emptyObject,
  query: emptyObject,
  body: z.object({ organizationSlug, token: actionToken, password })
});

export const updateUserStatusSchema = z.object({
  params: z.object({ userId: z.string().uuid() }),
  body: z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]) }),
  query: emptyObject
});

export const verifyComplaintSchema = z.object({
  params: z.object({ complaintId: z.string().uuid() }),
  body: emptyObject.optional().default({}),
  query: emptyObject
});

export const updateAssignedTaskSchema = z.object({
  params: z.object({ assignmentId: z.string().uuid() }),
  body: z.object({
    status: z.enum(["ACCEPTED", "IN_PROGRESS", "COMPLETED"]),
    note: z.string().trim().min(10).max(2000).optional()
  }).superRefine((body, context) => {
    if (body.status === "COMPLETED" && !body.note) {
      context.addIssue({
        code: "custom",
        path: ["note"],
        message: "A work summary of at least 10 characters is required to resolve a complaint."
      });
    }
  }),
  query: emptyObject
});

export type RegisterClientInput = z.infer<typeof registerClientSchema>["body"];
export type LoginInput = z.infer<typeof loginSchema>["body"];
export type UpdateCurrentProfileInput = z.infer<typeof updateCurrentProfileSchema>["body"];
export type ChangeCurrentPasswordInput = z.infer<typeof changeCurrentPasswordSchema>["body"];
export type RequestEmailChangeInput = z.infer<typeof requestEmailChangeSchema>["body"];
export type VerifyEmailChangeInput = z.infer<typeof verifyEmailChangeSchema>["body"];
export type EmailActionInput = z.infer<typeof emailActionSchema>["body"];
export type ActivateAccountInput = z.infer<typeof activateAccountSchema>["body"];
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>["body"];
export type UpdateUserStatusInput = z.infer<typeof updateUserStatusSchema>;
export type UpdateAssignedTaskInput = z.infer<typeof updateAssignedTaskSchema>["body"];
