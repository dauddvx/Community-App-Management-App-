import { Router } from "express";
import { RoleCode } from "../generated/prisma/client.js";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole,
  requireSameOrigin
} from "../middleware/auth.middleware.js";
import { billingAttachmentsUpload, getUploadedBillingAttachments } from "../middleware/billing-upload.js";
import { ApiError } from "../utils/api-error.js";
import {
  addComplaintBillAttachments,
  createComplaintBill,
  getBillingWorkflowPermissions,
  getComplaintBill,
  getComplaintBillAttachment,
  issueInvoice,
  listBillableServices,
  listComplaintBills,
  listEligibleComplaintTasks,
  resendInvoiceEmail,
  reviewComplaintBill,
  submitComplaintBill,
  updateComplaintBill
} from "../services/billing.service.js";
import { validateRequest } from "../validators/request.validator.js";
import {
  billIssueSchema,
  billListSchema,
  billReviewSchema,
  complaintBillCreateSchema,
  complaintBillUpdateSchema,
  invoiceEmailResendSchema,
  invoiceAttachmentIdSchema,
  invoiceIdSchema
} from "../validators/billing.validator.js";

const router = Router();
router.use(
  authenticate,
  authorizePermission,
  requireRole(RoleCode.ADMIN, RoleCode.MANAGER, RoleCode.WORKER, RoleCode.FIELD_WORKER)
);

router.get("/permissions", async (request, response) => {
  const { organizationId, role } = getAuthContext(request);
  response.json({ data: await getBillingWorkflowPermissions(organizationId, role) });
});

router.get("/complaints", async (request, response) => {
  const { organizationId, userId, role } = getAuthContext(request);
  response.json({ data: await listEligibleComplaintTasks(organizationId, userId, role) });
});

router.get("/services", async (request, response) => {
  const { organizationId, role } = getAuthContext(request);
  response.json({ data: await listBillableServices(organizationId, role) });
});

router.get("/bills", validateRequest(billListSchema), async (request, response) => {
  const { organizationId, userId, role } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: Parameters<typeof listComplaintBills>[3];
  };
  response.json({ data: await listComplaintBills(organizationId, userId, role, validated.query) });
});

router.post(
  "/bills",
  requireSameOrigin,
  validateRequest(complaintBillCreateSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof createComplaintBill>[3];
    };
    response.status(201).json({
      data: await createComplaintBill(organizationId, userId, role, validated.body)
    });
  }
);

router.get("/bills/:invoiceId", validateRequest(invoiceIdSchema), async (request, response) => {
  const { organizationId, userId, role } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { invoiceId: string } };
  response.json({
    data: await getComplaintBill(organizationId, validated.params.invoiceId, userId, role)
  });
});

router.patch(
  "/bills/:invoiceId",
  requireSameOrigin,
  validateRequest(complaintBillUpdateSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { invoiceId: string };
      body: Parameters<typeof updateComplaintBill>[4];
    };
    response.json({
      data: await updateComplaintBill(
        organizationId,
        validated.params.invoiceId,
        userId,
        role,
        validated.body
      )
    });
  }
);

router.post(
  "/bills/:invoiceId/submit",
  requireSameOrigin,
  validateRequest(invoiceIdSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { invoiceId: string } };
    response.json({
      data: await submitComplaintBill(organizationId, validated.params.invoiceId, userId, role)
    });
  }
);

router.post(
  "/bills/:invoiceId/review",
  requireSameOrigin,
  validateRequest(billReviewSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { invoiceId: string };
      body: { action: "APPROVE" | "REJECT" | "REQUEST_CORRECTION"; reason?: string };
    };
    response.json({
      data: await reviewComplaintBill(
        organizationId,
        validated.params.invoiceId,
        userId,
        role,
        validated.body.action,
        validated.body.reason
      )
    });
  }
);

router.post(
  "/bills/:invoiceId/send",
  requireSameOrigin,
  validateRequest(billIssueSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const permissions = await getBillingWorkflowPermissions(organizationId, role);
    if (!permissions.canSendInvoices) {
      throw new ApiError(403, "INVOICE_SENDING_FORBIDDEN", "Your organization has not authorized you to send invoices.");
    }
    const validated = response.locals.validatedRequest as {
      params: { invoiceId: string };
      body: { clientProfileId: string };
    };
    response.json({
      data: await issueInvoice(
        organizationId,
        userId,
        validated.params.invoiceId,
        validated.body.clientProfileId
      )
    });
  }
);

router.post(
  "/bills/:invoiceId/email/resend",
  requireSameOrigin,
  validateRequest(invoiceEmailResendSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const permissions = await getBillingWorkflowPermissions(organizationId, role);
    if (!permissions.canSendInvoices) {
      throw new ApiError(403, "INVOICE_SENDING_FORBIDDEN", "Your organization has not authorized you to resend invoices.");
    }
    const validated = response.locals.validatedRequest as {
      params: { invoiceId: string };
      body: { confirmResend: boolean };
    };
    response.json({
      data: await resendInvoiceEmail(
        organizationId,
        validated.params.invoiceId,
        userId,
        validated.body.confirmResend
      )
    });
  }
);

router.post(
  "/bills/:invoiceId/attachments",
  requireSameOrigin,
  validateRequest(invoiceIdSchema),
  billingAttachmentsUpload,
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { invoiceId: string } };
    response.status(201).json({
      data: await addComplaintBillAttachments(
        organizationId,
        validated.params.invoiceId,
        userId,
        role,
        getUploadedBillingAttachments(request)
      )
    });
  }
);

router.get(
  "/bills/:invoiceId/attachments/:attachmentId",
  validateRequest(invoiceAttachmentIdSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { invoiceId: string; attachmentId: string };
    };
    const attachment = await getComplaintBillAttachment(
      organizationId,
      validated.params.invoiceId,
      validated.params.attachmentId,
      userId,
      role
    );
    response.type(attachment.contentType);
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`);
    response.send(attachment.bytes);
  }
);

export { router as billingWorkflowRouter };
