import { Router } from "express";
import { z } from "zod";
import { RoleCode } from "../generated/prisma/client.js";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole,
  requireSameOrigin
} from "../middleware/auth.middleware.js";
import {
  clearEmployeePermissionOverride,
  getAccessControlOverview,
  getEmployeePermissionDetails,
  listAccessHistory,
  permissionActions,
  permissionModules,
  restoreRolePermissionDefaults,
  setEmployeePermissionOverride,
  setRolePermission
} from "../services/permission.service.js";
import { ApiError } from "../utils/api-error.js";
import { validateRequest } from "../validators/request.validator.js";

const router = Router();
router.use(authenticate, authorizePermission, requireRole(RoleCode.ADMIN));

const roleCodeSchema = z.enum(["ADMIN", "CLIENT", "MANAGER", "WORKER", "FIELD_WORKER"]);
const permissionSchema = z.object({
  module: z.enum(permissionModules),
  action: z.enum(permissionActions)
});
const rolePermissionSchema = z.object({
  params: z.object({ roleCode: roleCodeSchema }),
  body: permissionSchema.extend({ granted: z.boolean() })
});
const employeePermissionSchema = z.object({
  params: z.object({ employeeId: z.string().uuid() }),
  body: permissionSchema.extend({
    granted: z.boolean(),
    expiresAt: z.string().datetime().nullable().optional(),
    reason: z.string().trim().max(500).optional()
  })
});
const employeeIdSchema = z.object({ params: z.object({ employeeId: z.string().uuid() }) });
const clearOverrideSchema = z.object({
  params: z.object({ employeeId: z.string().uuid(), permissionId: z.string().uuid() })
});
const historySchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
});

router.get("/", async (request, response) => {
  const { organizationId } = getAuthContext(request);
  response.json({ data: await getAccessControlOverview(organizationId) });
});

router.get("/history", validateRequest(historySchema), async (request, response) => {
  const { organizationId } = getAuthContext(request);
  const validated = response.locals.validatedRequest as { query: { page: number; pageSize: number } };
  response.json({
    data: await listAccessHistory(organizationId, validated.query.page, validated.query.pageSize)
  });
});

router.patch(
  "/roles/:roleCode/permissions",
  requireSameOrigin,
  validateRequest(rolePermissionSchema),
  async (request, response) => {
    const { organizationId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { roleCode: RoleCode };
      body: { module: typeof permissionModules[number]; action: typeof permissionActions[number]; granted: boolean };
    };
    response.json({
      data: await setRolePermission(
        organizationId,
        getAuthContext(request),
        validated.params.roleCode,
        { module: validated.body.module, action: validated.body.action },
        validated.body.granted
      )
    });
  }
);

router.post(
  "/roles/:roleCode/restore-defaults",
  requireSameOrigin,
  validateRequest(z.object({ params: z.object({ roleCode: roleCodeSchema }) })),
  async (request, response) => {
    const { organizationId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { roleCode: RoleCode } };
    response.json({
      data: await restoreRolePermissionDefaults(
        organizationId,
        getAuthContext(request),
        validated.params.roleCode
      )
    });
  }
);

router.get(
  "/employees/:employeeId/permissions",
  validateRequest(employeeIdSchema),
  async (request, response) => {
    const { organizationId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as { params: { employeeId: string } };
    response.json({
      data: await getEmployeePermissionDetails(
        organizationId,
        validated.params.employeeId,
        getAuthContext(request)
      )
    });
  }
);

router.put(
  "/employees/:employeeId/permissions",
  requireSameOrigin,
  validateRequest(employeePermissionSchema),
  async (request, response) => {
    const { organizationId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { employeeId: string };
      body: {
        module: typeof permissionModules[number];
        action: typeof permissionActions[number];
        granted: boolean;
        expiresAt?: string | null;
        reason?: string;
      };
    };
    const expiresAt = validated.body.expiresAt ? new Date(validated.body.expiresAt) : null;
    if (expiresAt && expiresAt <= new Date()) {
      throw new ApiError(400, "INVALID_EXPIRATION", "Temporary permissions must expire in the future.");
    }
    response.json({
      data: await setEmployeePermissionOverride(
        organizationId,
        getAuthContext(request),
        validated.params.employeeId,
        { module: validated.body.module, action: validated.body.action },
        validated.body.granted,
        expiresAt,
        validated.body.reason
      )
    });
  }
);

router.delete(
  "/employees/:employeeId/permissions/:permissionId",
  requireSameOrigin,
  validateRequest(clearOverrideSchema),
  async (request, response) => {
    const { organizationId } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { employeeId: string; permissionId: string };
    };
    response.json({
      data: await clearEmployeePermissionOverride(
        organizationId,
        getAuthContext(request),
        validated.params.employeeId,
        validated.params.permissionId
      )
    });
  }
);

export { router as accessControlRouter };
