import { Router } from "express";
import { RoleCode } from "../generated/prisma/client.js";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole,
  requireSameOrigin
} from "../middleware/auth.middleware.js";
import {
  createInvoiceAdjustment,
  createService,
  generateInvoiceDrafts,
  getBillingSummary,
  getBillingSettings,
  getInvoiceDetails,
  getInvoicePdf,
  issueInvoice,
  listCompletedWork,
  listBillingProperties,
  listInvoices,
  listServices,
  previewInvoices,
  recordInvoicePayment,
  resendInvoiceEmail,
  setWorkBillable,
  updateBillingSettings,
  updateService
} from "../services/billing.service.js";
import { validateRequest } from "../validators/request.validator.js";
import {
  completedWorkSchema,
  billingSummarySchema,
  createServiceSchema,
  generateInvoicesSchema,
  invoiceAdjustmentSchema,
  invoiceEmailResendSchema,
  invoiceIdSchema,
  invoiceListSchema,
  invoicePaymentSchema,
  serviceListSchema,
  updateBillingSettingsSchema,
  updateServiceSchema
} from "../validators/billing.validator.js";

const router = Router();
router.use(authenticate, authorizePermission, requireRole(RoleCode.ADMIN));

router.get("/services", validateRequest(serviceListSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  response.json({ data: await listServices(organizationId) });
});

router.get("/properties", async (request, response) => {
  const { organizationId } = getAuthContext(request);
  response.json({ data: await listBillingProperties(organizationId) });
});

router.get("/summary", validateRequest(billingSummarySchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { query: { month?: string } };
  response.json({ data: await getBillingSummary(organizationId, validated.query.month) });
});

router.post(
  "/services",
  requireSameOrigin,
  validateRequest(createServiceSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof createService>[2];
    };
    response.status(201).json({ data: await createService(organizationId, userId, validated.body) });
  }
);

router.patch(
  "/services/:serviceId",
  requireSameOrigin,
  validateRequest(updateServiceSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { serviceId: string };
      body: Parameters<typeof updateService>[3];
    };
    response.json({
      data: await updateService(organizationId, userId, validated.params.serviceId, validated.body)
    });
  }
);

router.get("/settings", async (request, response) => {
  const { organizationId } = getAuthContext(request);
  response.json({ data: await getBillingSettings(organizationId) });
});

router.patch(
  "/settings",
  requireSameOrigin,
  validateRequest(updateBillingSettingsSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof updateBillingSettings>[1];
    };
    response.json({ data: await updateBillingSettings(organizationId, validated.body, userId) });
  }
);

router.get("/completed-work", async (request, response) => {
  const { organizationId } = getAuthContext(request);
  response.json({ data: await listCompletedWork(organizationId) });
});

router.patch(
  "/completed-work/:complaintId",
  requireSameOrigin,
  validateRequest(completedWorkSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { complaintId: string };
      body: Parameters<typeof setWorkBillable>[3];
    };
    response.json({
      data: await setWorkBillable(
        organizationId,
        userId,
        validated.params.complaintId,
        validated.body
      )
    });
  }
);

router.get("/invoices", validateRequest(invoiceListSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: Parameters<typeof listInvoices>[1];
  };
  response.json({ data: await listInvoices(organizationId, validated.query) });
});

router.post(
  "/invoices/preview",
  requireSameOrigin,
  validateRequest(generateInvoicesSchema),
  async (request, response) => {
    const { organizationId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: { periodStart: string; periodEnd: string };
    };
    response.json({
      data: await previewInvoices(organizationId, validated.body.periodStart, validated.body.periodEnd)
    });
  }
);

router.post(
  "/invoices/generate",
  requireSameOrigin,
  validateRequest(generateInvoicesSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: { periodStart: string; periodEnd: string };
    };
    response.status(201).json({
      data: await generateInvoiceDrafts(
        organizationId,
        validated.body.periodStart,
        validated.body.periodEnd,
        userId
      )
    });
  }
);

router.get("/invoices/:invoiceId/pdf", validateRequest(invoiceIdSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { invoiceId: string } };
  const result = await getInvoicePdf(organizationId, validated.params.invoiceId);
  response.type("application/pdf");
  response.setHeader("Content-Disposition", `attachment; filename="${result.invoiceNumber}.pdf"`);
  response.send(result.pdf);
});

router.get("/invoices/:invoiceId", validateRequest(invoiceIdSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { invoiceId: string } };
  response.json({ data: await getInvoiceDetails(organizationId, validated.params.invoiceId) });
});

router.post(
  "/invoices/:invoiceId/issue",
  requireSameOrigin,
  validateRequest(invoiceIdSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { invoiceId: string } };
    response.json({ data: await issueInvoice(organizationId, userId, validated.params.invoiceId) });
  }
);

router.post(
  "/invoices/:invoiceId/email/resend",
  requireSameOrigin,
  validateRequest(invoiceEmailResendSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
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
  "/invoices/:invoiceId/adjustments",
  requireSameOrigin,
  validateRequest(invoiceAdjustmentSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { invoiceId: string };
      body: Parameters<typeof createInvoiceAdjustment>[3];
    };
    response.status(201).json({
      data: await createInvoiceAdjustment(
        organizationId,
        userId,
        validated.params.invoiceId,
        validated.body
      )
    });
  }
);

router.post(
  "/invoices/:invoiceId/payments",
  requireSameOrigin,
  validateRequest(invoicePaymentSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { invoiceId: string };
      body: Parameters<typeof recordInvoicePayment>[3];
    };
    response.status(201).json({
      data: await recordInvoicePayment(
        organizationId,
        userId,
        validated.params.invoiceId,
        validated.body
      )
    });
  }
);

export { router as billingRouter };
