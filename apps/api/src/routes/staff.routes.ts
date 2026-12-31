import { Router } from "express";
import { AssignmentStatus, RoleCode } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole,
  requireSameOrigin
} from "../middleware/auth.middleware.js";
import { ApiError } from "../utils/api-error.js";
import {
  addTaskEvidenceImages,
  getStaffComplaint,
  listStaffNotifications
} from "../services/complaint.service.js";
import { addTaskWorkRemark, updateAssignedTask } from "../services/task.service.js";
import { complaintImagesUpload, getUploadedImages } from "../middleware/complaint-upload.js";
import { validateRequest } from "../validators/request.validator.js";
import { updateAssignedTaskSchema } from "../validators/auth.validator.js";
import {
  assignmentIdSchema,
  complaintIdSchema,
  staffTaskListSchema,
  taskEvidenceUploadSchema
} from "../validators/complaint.validator.js";
import {
  fieldWorkerCreateViolationSchema,
  fieldWorkerViolationListSchema,
  violationIdSchema,
  violationOptionsSchema,
  taskRemarkSchema
} from "../validators/management.validator.js";
import {
  createViolation,
  getFieldWorkerViolation,
  listFieldWorkerViolationOptions,
  listFieldWorkerViolations
} from "../services/violation.service.js";

const router = Router();
router.use(authenticate, authorizePermission, requireRole(RoleCode.WORKER, RoleCode.FIELD_WORKER));

router.get("/notifications", async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  response.json({ data: await listStaffNotifications(organizationId, userId) });
});

router.get("/tasks", validateRequest(staffTaskListSchema), async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as {
    query: {
      includeCompleted: "true" | "false";
      status?: "ASSIGNED" | "ACCEPTED" | "IN_PROGRESS" | "COMPLETED";
      search?: string;
      priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
      page: number;
      pageSize: number;
    };
  };
  const query = validated.query;
  const includeCompleted = validated.query.includeCompleted === "true";
  const result = await withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: { organizationId, userId, isActive: true, deletedAt: null },
      select: { id: true }
    });
    if (!employee) {
      return {
        tasks: [],
        pagination: { page: query.page, pageSize: query.pageSize, total: 0, totalPages: 0 }
      };
    }
    const search = query.search?.trim();
    const where = {
        organizationId,
        employeeProfileId: employee.id,
        status: query.status
          ? {
              ASSIGNED: AssignmentStatus.ASSIGNED,
              ACCEPTED: AssignmentStatus.ACCEPTED,
              IN_PROGRESS: AssignmentStatus.IN_PROGRESS,
              COMPLETED: AssignmentStatus.COMPLETED
            }[query.status]
          : {
              in: includeCompleted
                ? [
                    AssignmentStatus.ASSIGNED,
                    AssignmentStatus.ACCEPTED,
                    AssignmentStatus.IN_PROGRESS,
                    AssignmentStatus.COMPLETED
                  ]
                : [AssignmentStatus.ASSIGNED, AssignmentStatus.ACCEPTED, AssignmentStatus.IN_PROGRESS]
            },
        ...(!includeCompleted && query.status !== "COMPLETED" ? { endedAt: null } : {}),
        ...(query.priority ? { priority: query.priority } : {}),
        ...(search
          ? {
              complaint: {
                OR: [
                  { title: { contains: search, mode: "insensitive" as const } },
                  { reference: { contains: search, mode: "insensitive" as const } },
                  {
                    clientProperty: {
                      property: { name: { contains: search, mode: "insensitive" as const } }
                    }
                  }
                ]
              }
            }
          : {})
      };
    const total = await transaction.taskAssignment.count({ where });
    const tasks = await transaction.taskAssignment.findMany({
      where,
      orderBy: { assignedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        status: true,
        priority: true,
        instructions: true,
        dueAt: true,
        assignedAt: true,
        complaint: {
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            priority: true,
            clientProperty: { select: { property: { select: { name: true, addressLine1: true, city: true } } } }
          }
        }
      }
    });
    return {
      tasks,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize)
      }
    };
  });
  response.json({ data: result });
});

router.get(
  "/tasks/:complaintId",
  validateRequest(complaintIdSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { complaintId: string } };
    response.json({
      data: await getStaffComplaint(organizationId, userId, validated.params.complaintId)
    });
  }
);

router.get("/tasks/:complaintId/history", validateRequest(complaintIdSchema), async (request, response) => {
  const { organizationId, userId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { params: { complaintId: string } };
  const complaintId = validated.params.complaintId;
  const history = await withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: { organizationId, userId, isActive: true, deletedAt: null },
      select: { id: true }
    });
    if (!employee) {
      throw new ApiError(404, "TASK_NOT_FOUND", "The assigned task was not found.");
    }
    const assignment = await transaction.taskAssignment.findFirst({
      where: { organizationId, complaintId, employeeProfileId: employee.id },
      select: { id: true }
    });
    if (!assignment) {
      throw new ApiError(404, "TASK_NOT_FOUND", "The assigned task was not found.");
    }
    return transaction.taskHistory.findMany({
      where: { organizationId, complaintId },
      orderBy: { createdAt: "asc" },
      select: {
        eventType: true,
        assignmentId: true,
        fromStatus: true,
        toStatus: true,
        note: true,
        createdAt: true,
        actor: { select: { displayName: true } }
      }
    });
  });
  response.json({ data: history });
});

router.post(
  "/tasks/:assignmentId/remarks",
  requireSameOrigin,
  validateRequest(taskRemarkSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { assignmentId: string };
      body: { note: string };
    };
    response.status(201).json({
      data: await addTaskWorkRemark(
        organizationId,
        userId,
        validated.params.assignmentId,
        validated.body.note
      )
    });
  }
);

router.patch(
  "/tasks/:assignmentId/status",
  requireSameOrigin,
  validateRequest(updateAssignedTaskSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { assignmentId: string };
      body: { status: "ACCEPTED" | "IN_PROGRESS" | "COMPLETED"; note?: string };
    };
    const task = await updateAssignedTask(
      organizationId,
      userId,
      validated.params.assignmentId,
      validated.body.status,
      validated.body.note
    );
    response.json({ data: task });
  }
);

router.post(
  "/tasks/:assignmentId/attachments",
  requireSameOrigin,
  complaintImagesUpload,
  validateRequest(taskEvidenceUploadSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { assignmentId: string };
      body: { kind: "BEFORE_MAINTENANCE" | "AFTER_MAINTENANCE" };
    };
    const files = getUploadedImages(request);
    if (files.length === 0) {
      throw new ApiError(400, "ATTACHMENTS_REQUIRED", "Upload at least one maintenance evidence photo.");
    }
    const attachments = await addTaskEvidenceImages(
      organizationId,
      userId,
      validated.params.assignmentId,
      files,
      validated.body.kind
    );
    response.status(201).json({ data: attachments });
  }
);

router.get(
  "/violations/options",
  requireRole(RoleCode.FIELD_WORKER),
  validateRequest(violationOptionsSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { query: { search?: string } };
    response.json({
      data: await listFieldWorkerViolationOptions(
        organizationId,
        userId,
        validated.query.search
      )
    });
  }
);

router.get(
  "/violations",
  requireRole(RoleCode.FIELD_WORKER),
  validateRequest(fieldWorkerViolationListSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      query: Parameters<typeof listFieldWorkerViolations>[2];
    };
    response.json({
      data: await listFieldWorkerViolations(organizationId, userId, validated.query)
    });
  }
);

router.get(
  "/violations/:violationId",
  requireRole(RoleCode.FIELD_WORKER),
  validateRequest(violationIdSchema),
  async (request, response) => {
    const { organizationId, userId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string };
    };
    response.json({
      data: await getFieldWorkerViolation(
        organizationId,
        userId,
        validated.params.violationId
      )
    });
  }
);

router.post(
  "/violations",
  requireRole(RoleCode.FIELD_WORKER),
  requireSameOrigin,
  complaintImagesUpload,
  validateRequest(fieldWorkerCreateViolationSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      body: Parameters<typeof createViolation>[2];
    };
    const report = await createViolation(
      organizationId,
      userId,
      validated.body,
      getUploadedImages(request),
      role
    );
    response.status(201).json({ data: report });
  }
);

export { router as staffRouter };
