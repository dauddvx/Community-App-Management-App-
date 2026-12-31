import { Router } from "express";
import { RoleCode } from "../generated/prisma/client.js";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole
} from "../middleware/auth.middleware.js";
import {
  getClientBillingSummary,
  getInvoiceDetails,
  getInvoicePdf,
  listClientInvoices
} from "../services/billing.service.js";
import { validateRequest } from "../validators/request.validator.js";
import { invoiceIdSchema, invoiceListSchema } from "../validators/billing.validator.js";

const router = Router();
router.use(authenticate, authorizePermission, requireRole(RoleCode.CLIENT));

router.get("/invoices", validateRequest(invoiceListSchema), async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: Parameters<typeof listClientInvoices>[2];
  };
  response.json({ data: await listClientInvoices(organizationId, userId, validated.query) });
});

router.get("/billing-summary", async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  response.json({ data: await getClientBillingSummary(organizationId, userId) });
});

router.get("/invoices/:invoiceId/pdf", validateRequest(invoiceIdSchema), async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { invoiceId: string } };
  const result = await getInvoicePdf(organizationId, validated.params.invoiceId, userId);
  response.type("application/pdf");
  response.setHeader("Content-Disposition", `attachment; filename="${result.invoiceNumber}.pdf"`);
  response.send(result.pdf);
});

router.get("/invoices/:invoiceId", validateRequest(invoiceIdSchema), async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { invoiceId: string } };
  response.json({ data: await getInvoiceDetails(organizationId, validated.params.invoiceId, userId) });
});

export { router as clientBillingRouter };
