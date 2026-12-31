import { Router } from "express";
import { RoleCode } from "../generated/prisma/client.js";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole,
  requireSameOrigin
} from "../middleware/auth.middleware.js";
import { complaintImagesUpload, getUploadedImages } from "../middleware/complaint-upload.js";
import {
  createEmployee,
  getEmployee,
  listEmployees,
  revokeEmployeeInvitation,
  resendEmployeeActivation,
  revokeEmployeeSessions,
  setEmployeeStatus,
  updateEmployeeRole,
  updateEmployeeProfile
} from "../services/employee.service.js";
import {
  addViolationAdministrativeRemark,
  acknowledgeViolationWarning,
  createViolation,
  createViolationCategory,
  getAdminViolation,
  listAdminViolations,
  listViolationCategories,
  listViolationOptions,
  decideViolationFine,
  getViolationReporting,
  issueViolationWarning,
  proposeViolationFine,
  reviewViolationAppeal,
  updateViolationCategory,
  updateViolationStatus
} from "../services/violation.service.js";
import { listAdminClients } from "../services/admin.service.js";
import { createViolationFineInvoice } from "../services/billing.service.js";
import { ApiError } from "../utils/api-error.js";
import { validateRequest } from "../validators/request.validator.js";
import {
  adminClientListSchema,
  adminViolationListSchema,
  createViolationCategorySchema,
  issueViolationWarningSchema,
  proposeViolationFineSchema,
  reviewViolationAppealSchema,
  violationReportSchema,
  decideViolationFineSchema,
  createEmployeeSchema,
  createViolationSchema,
  employeeIdSchema,
  employeeListSchema,
  updateEmployeeProfileSchema,
  updateEmployeeRoleSchema,
  updateEmployeeStatusSchema,
  updateViolationCategorySchema,
  updateViolationStatusSchema,
  violationCategoryListSchema,
  violationIdSchema,
  violationOptionsSchema,
  violationRemarkSchema
} from "../validators/management.validator.js";
import { violationFineInvoiceSchema } from "../validators/billing.validator.js";

const router = Router();
router.use(authenticate, authorizePermission, requireRole(RoleCode.ADMIN, RoleCode.MANAGER));

router.get("/clients", validateRequest(adminClientListSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: { search?: string; page: number; pageSize: number };
  };
  response.json({ data: await listAdminClients(organizationId, validated.query) });
});

router.get("/employees", validateRequest(employeeListSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: Parameters<typeof listEmployees>[1];
  };
  response.json({ data: await listEmployees(organizationId, validated.query) });
});

router.post(
  "/employees",
  requireRole(RoleCode.ADMIN),
  requireSameOrigin,
  validateRequest(createEmployeeSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof createEmployee>[2];
    };
    response.status(201).json({
      data: await createEmployee(organizationId, userId, validated.body)
    });
  }
);

router.get("/employees/:employeeId", validateRequest(employeeIdSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { employeeId: string } };
  response.json({ data: await getEmployee(organizationId, validated.params.employeeId) });
});

router.patch(
  "/employees/:employeeId",
  requireSameOrigin,
  validateRequest(updateEmployeeProfileSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { employeeId: string };
      body: Parameters<typeof updateEmployeeProfile>[4];
    };
    response.json({
      data: await updateEmployeeProfile(
        organizationId,
        userId,
        role,
        validated.params.employeeId,
        validated.body
      )
    });
  }
);

router.patch(
  "/employees/:employeeId/role",
  requireRole(RoleCode.ADMIN),
  requireSameOrigin,
  validateRequest(updateEmployeeRoleSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { employeeId: string };
      body: Parameters<typeof updateEmployeeRole>[3];
    };
    response.json({
      data: await updateEmployeeRole(
        organizationId,
        userId,
        validated.params.employeeId,
        validated.body
      )
    });
  }
);

router.patch(
  "/employees/:employeeId/status",
  requireSameOrigin,
  validateRequest(updateEmployeeStatusSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { employeeId: string };
      body: { status: "ACTIVE" | "SUSPENDED" };
    };
    response.json({
      data: await setEmployeeStatus(
        organizationId,
        userId,
        role,
        validated.params.employeeId,
        validated.body.status
      )
    });
  }
);

router.delete(
  "/employees/:employeeId/sessions",
  requireRole(RoleCode.ADMIN),
  requireSameOrigin,
  validateRequest(employeeIdSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { employeeId: string } };
    response.json({
      data: await revokeEmployeeSessions(organizationId, userId, validated.params.employeeId)
    });
  }
);

router.post(
  "/employees/:employeeId/activation",
  requireRole(RoleCode.ADMIN),
  requireSameOrigin,
  validateRequest(employeeIdSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { employeeId: string } };
    await resendEmployeeActivation(organizationId, userId, role, validated.params.employeeId);
    response.status(202).json({ message: "If the employee is eligible, an activation email will be sent." });
  }
);

router.delete(
  "/employees/:employeeId/activation",
  requireRole(RoleCode.ADMIN),
  requireSameOrigin,
  validateRequest(employeeIdSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { employeeId: string } };
    response.json({
      data: await revokeEmployeeInvitation(organizationId, userId, validated.params.employeeId)
    });
  }
);

router.get("/violations/options", validateRequest(violationOptionsSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { query: { search?: string } };
  response.json({ data: await listViolationOptions(organizationId, validated.query.search) });
});

router.get("/violation-categories", validateRequest(violationCategoryListSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { query: { includeInactive?: "true" | "false" } };
  response.json({
    data: await listViolationCategories(
      organizationId,
      validated.query.includeInactive !== "false"
    )
  });
});

router.post(
  "/violation-categories",
  requireSameOrigin,
  validateRequest(createViolationCategorySchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    if (role !== RoleCode.ADMIN) {
      throw new ApiError(403, "FORBIDDEN", "Only administrators can manage violation categories.");
    }
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof createViolationCategory>[2];
    };
    response.status(201).json({
      data: await createViolationCategory(organizationId, userId, validated.body)
    });
  }
);

router.patch(
  "/violation-categories/:categoryId",
  requireSameOrigin,
  validateRequest(updateViolationCategorySchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    if (role !== RoleCode.ADMIN) {
      throw new ApiError(403, "FORBIDDEN", "Only administrators can manage violation categories.");
    }
    const validated = response.locals.validatedRequest as {
      params: { categoryId: string };
      body: Parameters<typeof updateViolationCategory>[3];
    };
    response.json({
      data: await updateViolationCategory(
        organizationId,
        userId,
        validated.params.categoryId,
        validated.body
      )
    });
});

router.get("/violations", validateRequest(adminViolationListSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: Parameters<typeof listAdminViolations>[1];
  };
  response.json({ data: await listAdminViolations(organizationId, validated.query) });
});

router.get("/violation-reports", validateRequest(violationReportSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: { startDate?: string; endDate?: string };
  };
  response.json({
    data: await getViolationReporting(organizationId, validated.query)
  });
});

router.post(
  "/violations",
  requireSameOrigin,
  complaintImagesUpload,
  validateRequest(createViolationSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof createViolation>[2];
    };
    const files = getUploadedImages(request);
    const violation = await createViolation(organizationId, userId, validated.body, files, role);
    response.status(201).json({ data: violation });
  }
);

router.post(
  "/violations/:violationId/warnings",
  requireSameOrigin,
  validateRequest(issueViolationWarningSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string };
      body: Parameters<typeof issueViolationWarning>[3];
    };
    response.status(201).json({
      data: await issueViolationWarning(
        organizationId,
        userId,
        validated.params.violationId,
        validated.body
      )
    });
  }
);

router.post(
  "/violations/:violationId/fines",
  requireSameOrigin,
  validateRequest(proposeViolationFineSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string };
      body: Parameters<typeof proposeViolationFine>[3];
    };
    response.status(201).json({
      data: await proposeViolationFine(
        organizationId,
        userId,
        validated.params.violationId,
        validated.body
      )
    });
  }
);

router.patch(
  "/violations/:violationId/appeals/:appealId",
  requireSameOrigin,
  validateRequest(reviewViolationAppealSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string; appealId: string };
      body: Parameters<typeof reviewViolationAppeal>[4];
    };
    response.json({
      data: await reviewViolationAppeal(
        organizationId,
        userId,
        validated.params.violationId,
        validated.params.appealId,
        validated.body
      )
    });
  }
);

router.patch(
  "/violations/:violationId/fines/:fineId",
  requireSameOrigin,
  validateRequest(decideViolationFineSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string; fineId: string };
      body: Parameters<typeof decideViolationFine>[5];
    };
    response.json({
      data: await decideViolationFine(
        organizationId,
        userId,
        role,
        validated.params.violationId,
        validated.params.fineId,
        validated.body
      )
    });
  }
);

router.post(
  "/violations/:violationId/fines/:fineId/invoice",
  requireSameOrigin,
  validateRequest(violationFineInvoiceSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string; fineId: string };
    };
    response.status(201).json({
      data: await createViolationFineInvoice(
        organizationId,
        userId,
        role,
        validated.params.violationId,
        validated.params.fineId
      )
    });
  }
);

router.get("/violations/:violationId", validateRequest(violationIdSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { violationId: string } };
  response.json({ data: await getAdminViolation(organizationId, validated.params.violationId) });
});

router.patch(
  "/violations/:violationId/status",
  requireSameOrigin,
  validateRequest(updateViolationStatusSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string };
      body: Parameters<typeof updateViolationStatus>[3];
    };
    response.json({
      data: await updateViolationStatus(
        organizationId,
        userId,
        validated.params.violationId,
        validated.body
      )
    });
  }
);

router.post(
  "/violations/:violationId/remarks",
  requireSameOrigin,
  validateRequest(violationRemarkSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string };
      body: { note: string };
    };
    const history = await addViolationAdministrativeRemark(
      organizationId,
      userId,
      validated.params.violationId,
      validated.body.note
    );
    response.status(201).json({ data: history });
  }
);

export { router as adminManagementRouter };
