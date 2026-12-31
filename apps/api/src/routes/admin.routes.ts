import { Router } from "express";
import { RoleCode, UserStatus } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole,
  requireSameOrigin
} from "../middleware/auth.middleware.js";
import {
  addInternalComplaintRemark,
  assignComplaint,
  changeComplaintPriority,
  changeComplaintStatus,
  getAdminComplaint,
  listAdminComplaints,
  listComplaintCategories,
  listMaintenanceStaff
} from "../services/complaint.service.js";
import { updateAccountStatus, verifyResolvedComplaint } from "../services/admin.service.js";
import {
  getMaintenanceEvidencePolicy,
  updateMaintenanceEvidencePolicy
} from "../services/task.service.js";
import { validateRequest } from "../validators/request.validator.js";
import { updateUserStatusSchema, verifyComplaintSchema } from "../validators/auth.validator.js";
import {
  addComplaintRemarkSchema,
  assignComplaintSchema,
  changeComplaintPrioritySchema,
  changeComplaintStatusSchema,
  complaintIdSchema,
  complaintListSchema,
  maintenanceEvidencePolicySchema
} from "../validators/complaint.validator.js";

const router = Router();
router.use(authenticate, authorizePermission, requireRole(RoleCode.ADMIN, RoleCode.MANAGER));

router.get("/dashboard", async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const dashboard = await withOrganizationTransaction(organizationId, async (transaction) => {
    const complaintCount = await transaction.complaint.count({
      where: { organizationId, deletedAt: null }
    });
    const openComplaintCount = await transaction.complaint.count({
      where: {
        organizationId,
        deletedAt: null,
        status: { notIn: ["CLOSED", "REJECTED"] }
      }
    });
    const activeClientCount = await transaction.user.count({
      where: { organizationId, status: UserStatus.ACTIVE, role: { code: RoleCode.CLIENT }, deletedAt: null }
    });
    const activeStaffCount = await transaction.user.count({
      where: {
        organizationId,
        status: UserStatus.ACTIVE,
        role: { is: { code: { in: [RoleCode.WORKER, RoleCode.FIELD_WORKER] } } },
        deletedAt: null
      }
    });
    const complaintStatusCounts = await transaction.complaint.groupBy({
      by: ["status"],
      where: { organizationId, deletedAt: null },
      _count: { _all: true }
    });
    const violationStatusCounts = await transaction.violation.groupBy({
      by: ["status"],
      where: { organizationId, deletedAt: null },
      _count: { _all: true }
    });
    return {
      complaintCount,
      openComplaintCount,
      activeClientCount,
      activeStaffCount,
      complaintStatusCounts: complaintStatusCounts.map(({ status, _count }) => ({
        status,
        count: _count._all
      })),
      violationStatusCounts: violationStatusCounts.map(({ status, _count }) => ({
        status,
        count: _count._all
      }))
    };
  });
  response.json({ data: dashboard });
});

router.get("/complaints", validateRequest(complaintListSchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: Parameters<typeof listAdminComplaints>[1];
  };
  response.json({ data: await listAdminComplaints(organizationId, validated.query) });
});

router.get("/complaint-categories", async (request, response) => {
  const { organizationId } = getAuthContext(request);
  response.json({ data: await listComplaintCategories(organizationId) });
});

router.get("/maintenance-staff", async (request, response) => {
  const { organizationId } = getAuthContext(request);
  response.json({ data: await listMaintenanceStaff(organizationId) });
});

router.get(
  "/maintenance-evidence-policy",
  requireRole(RoleCode.ADMIN),
  async (request, response) => {
    const { organizationId } = getAuthContext(request);
    response.json({ data: await getMaintenanceEvidencePolicy(organizationId) });
  }
);

router.patch(
  "/maintenance-evidence-policy",
  requireRole(RoleCode.ADMIN),
  requireSameOrigin,
  validateRequest(maintenanceEvidencePolicySchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof updateMaintenanceEvidencePolicy>[2];
    };
    response.json({
      data: await updateMaintenanceEvidencePolicy(organizationId, userId, validated.body)
    });
  }
);

router.get(
  "/complaints/:complaintId",
  validateRequest(complaintIdSchema),
  async (request, response) => {
    const { organizationId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { complaintId: string } };
    response.json({ data: await getAdminComplaint(organizationId, validated.params.complaintId) });
  }
);

router.post(
  "/complaints/:complaintId/assign",
  requireSameOrigin,
  validateRequest(assignComplaintSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { complaintId: string };
      body: Parameters<typeof assignComplaint>[3];
    };
    response.json({
      data: await assignComplaint(
        organizationId,
        userId,
        validated.params.complaintId,
        validated.body
      )
    });
  }
);

router.patch(
  "/complaints/:complaintId/priority",
  requireSameOrigin,
  validateRequest(changeComplaintPrioritySchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { complaintId: string };
      body: Parameters<typeof changeComplaintPriority>[3];
    };
    response.json({
      data: await changeComplaintPriority(
        organizationId,
        userId,
        validated.params.complaintId,
        validated.body
      )
    });
  }
);

router.patch(
  "/complaints/:complaintId/status",
  requireSameOrigin,
  validateRequest(changeComplaintStatusSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { complaintId: string };
      body: Parameters<typeof changeComplaintStatus>[3];
    };
    response.json({
      data: await changeComplaintStatus(
        organizationId,
        userId,
        validated.params.complaintId,
        validated.body
      )
    });
  }
);

router.post(
  "/complaints/:complaintId/remarks",
  requireSameOrigin,
  validateRequest(addComplaintRemarkSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { complaintId: string };
      body: Parameters<typeof addInternalComplaintRemark>[3];
    };
    response.status(201).json({
      data: await addInternalComplaintRemark(
        organizationId,
        userId,
        validated.params.complaintId,
        validated.body
      )
    });
  }
);

router.patch(
  "/users/:userId/status",
  requireSameOrigin,
  validateRequest(updateUserStatusSchema),
  async (request, response) => {
    const { organizationId, userId: actorUserId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { userId: string };
      body: { status: "ACTIVE" | "SUSPENDED" };
    };
    const user = await updateAccountStatus(
      organizationId,
      actorUserId,
      role,
      validated.params.userId,
      validated.body.status
    );
    response.json({ data: user });
  }
);

router.post(
  "/complaints/:complaintId/verify",
  requireSameOrigin,
  validateRequest(verifyComplaintSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { complaintId: string } };
    const complaint = await verifyResolvedComplaint(
      organizationId,
      userId,
      validated.params.complaintId
    );
    response.json({ data: complaint });
  }
);

export { router as adminRouter };
