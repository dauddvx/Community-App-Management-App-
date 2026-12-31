import { Router } from "express";
import { RoleCode } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole,
  requireSameOrigin
} from "../middleware/auth.middleware.js";
import { complaintImagesUpload, getUploadedImages } from "../middleware/complaint-upload.js";
import {
  createClientComplaint,
  getClientComplaint,
  listClientComplaints,
  listClientNotifications,
  listComplaintCategories
} from "../services/complaint.service.js";
import {
  acknowledgeViolationWarning,
  getClientViolation,
  listClientViolations,
  respondToViolation,
  submitViolationAppeal
} from "../services/violation.service.js";
import { validateRequest } from "../validators/request.validator.js";
import {
  complaintIdSchema,
  complaintListSchema,
  createComplaintSchema
} from "../validators/complaint.validator.js";
import {
  acknowledgeViolationWarningSchema,
  clientViolationListSchema,
  submitViolationAppealSchema,
  violationIdSchema,
  violationResponseSchema
} from "../validators/management.validator.js";

const router = Router();
router.use(authenticate, authorizePermission, requireRole(RoleCode.CLIENT));

router.get("/properties", async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const properties = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.clientProperty.findMany({
      where: {
        organizationId,
        clientProfile: { userId, deletedAt: null },
        property: { isActive: true, deletedAt: null }
      },
      orderBy: { isPrimary: "desc" },
      select: {
        isPrimary: true,
        property: {
          select: {
            id: true,
            code: true,
            name: true,
            propertyType: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            region: true,
            postalCode: true,
            countryCode: true
          }
        }
      }
    })
  );
  response.json({ data: properties });
});

router.get("/complaint-categories", async (request, response) => {
  const { organizationId } = getAuthContext(request);
  response.json({ data: await listComplaintCategories(organizationId) });
});

router.get("/complaints", validateRequest(complaintListSchema), async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: Parameters<typeof listClientComplaints>[2];
  };
  response.json({ data: await listClientComplaints(organizationId, userId, validated.query) });
});

router.post(
  "/complaints",
  requireSameOrigin,
  complaintImagesUpload,
  validateRequest(createComplaintSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof createClientComplaint>[2];
    };
    const complaint = await createClientComplaint(
      organizationId,
      userId,
      validated.body,
      getUploadedImages(request)
    );
    response.status(201).json({ data: complaint });
  }
);

router.get(
  "/complaints/:complaintId",
  validateRequest(complaintIdSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { complaintId: string } };
    response.json({
      data: await getClientComplaint(organizationId, userId, validated.params.complaintId)
    });
  }
);

router.get("/notifications", async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  response.json({ data: await listClientNotifications(organizationId, userId) });
});

router.get("/violations", validateRequest(clientViolationListSchema), async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: Parameters<typeof listClientViolations>[2];
  };
  response.json({ data: await listClientViolations(organizationId, userId, validated.query) });
});

router.get("/violations/:violationId", validateRequest(violationIdSchema), async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { violationId: string } };
  response.json({
    data: await getClientViolation(organizationId, userId, validated.params.violationId)
  });
});

router.post(
  "/violations/:violationId/respond",
  requireSameOrigin,
  validateRequest(violationResponseSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string };
      body: { response: string };
    };
    response.status(201).json({
      data: await respondToViolation(
        organizationId,
        userId,
        validated.params.violationId,
        validated.body.response
      )
    });
  }
);

router.post(
  "/violations/:violationId/warnings/:warningId/acknowledge",
  requireSameOrigin,
  validateRequest(acknowledgeViolationWarningSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string; warningId: string };
    };
    response.status(201).json({
      data: await acknowledgeViolationWarning(
        organizationId,
        userId,
        validated.params.violationId,
        validated.params.warningId
      )
    });
  }
);

router.post(
  "/violations/:violationId/appeals",
  requireSameOrigin,
  validateRequest(submitViolationAppealSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string };
      body: { reason: string };
    };
    response.status(201).json({
      data: await submitViolationAppeal(
        organizationId,
        userId,
        validated.params.violationId,
        validated.body.reason
      )
    });
  }
);

export { router as clientRouter };
