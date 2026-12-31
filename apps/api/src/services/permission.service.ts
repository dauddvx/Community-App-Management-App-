import { RoleCode, UserStatus } from "../generated/prisma/client.js";
import type { Prisma } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import type { AuthContext } from "../types/auth.js";
import { ApiError } from "../utils/api-error.js";

export const permissionModules = [
  "DASHBOARD",
  "CLIENTS",
  "EMPLOYEES",
  "COMPLAINTS",
  "ASSIGNMENTS",
  "MAINTENANCE_TASKS",
  "BILLING",
  "INVOICE_VERIFICATION",
  "INVOICE_DELIVERY",
  "VIOLATIONS",
  "FINE_APPROVAL",
  "REPORTS",
  "NOTIFICATIONS",
  "ORGANIZATION_SETTINGS",
  "ACCESS_CONTROL"
] as const;

export const permissionActions = [
  "VIEW",
  "CREATE",
  "EDIT",
  "DELETE",
  "APPROVE",
  "ASSIGN",
  "VERIFY",
  "EXPORT",
  "MANAGE"
] as const;

export type PermissionModule = typeof permissionModules[number];
export type PermissionAction = typeof permissionActions[number];
export interface PermissionKey {
  module: PermissionModule;
  action: PermissionAction;
}

const defaultRoleGrants: Record<RoleCode, string[]> = {
  [RoleCode.ADMIN]: ["DASHBOARD:VIEW"],
  [RoleCode.MANAGER]: [
    "DASHBOARD:VIEW", "CLIENTS:VIEW", "EMPLOYEES:VIEW", "EMPLOYEES:EDIT",
    "COMPLAINTS:VIEW", "COMPLAINTS:CREATE", "COMPLAINTS:EDIT",
    "ASSIGNMENTS:VIEW", "ASSIGNMENTS:ASSIGN", "ASSIGNMENTS:EDIT",
    "MAINTENANCE_TASKS:VIEW", "MAINTENANCE_TASKS:EDIT",
    "BILLING:VIEW", "BILLING:CREATE", "BILLING:EDIT",
    "INVOICE_VERIFICATION:APPROVE", "INVOICE_DELIVERY:MANAGE",
    "VIOLATIONS:VIEW", "REPORTS:VIEW", "REPORTS:EXPORT", "NOTIFICATIONS:VIEW"
  ],
  [RoleCode.WORKER]: [
    "DASHBOARD:VIEW", "ASSIGNMENTS:VIEW", "MAINTENANCE_TASKS:VIEW",
    "MAINTENANCE_TASKS:EDIT", "MAINTENANCE_TASKS:CREATE",
    "BILLING:VIEW", "BILLING:CREATE", "NOTIFICATIONS:VIEW"
  ],
  [RoleCode.FIELD_WORKER]: [
    "DASHBOARD:VIEW", "ASSIGNMENTS:VIEW", "MAINTENANCE_TASKS:VIEW",
    "MAINTENANCE_TASKS:EDIT", "MAINTENANCE_TASKS:CREATE", "BILLING:VIEW",
    "VIOLATIONS:VIEW", "VIOLATIONS:CREATE", "VIOLATIONS:EDIT", "NOTIFICATIONS:VIEW"
  ],
  [RoleCode.CLIENT]: [
    "DASHBOARD:VIEW", "CLIENTS:VIEW", "COMPLAINTS:VIEW", "COMPLAINTS:CREATE",
    "BILLING:VIEW", "VIOLATIONS:VIEW", "VIOLATIONS:CREATE", "NOTIFICATIONS:VIEW"
  ]
};

function permissionKey(module: string, action: string): string {
  return `${module}:${action}`;
}

export async function getEffectivePermissions(auth: AuthContext): Promise<Set<string>> {
  return withOrganizationTransaction(auth.organizationId, (transaction) =>
    getEffectivePermissionsInTransaction(transaction, auth)
  );
}

export async function getEffectivePermissionsInTransaction(
  transaction: Prisma.TransactionClient,
  auth: AuthContext
): Promise<Set<string>> {
  const permissionRows = await transaction.permission.findMany({
    select: {
      id: true,
      module: true,
      action: true,
      roleGrants: {
        where: {
          organizationId: auth.organizationId,
          granted: true,
          role: { code: auth.role }
        },
        select: { id: true }
      }
    }
  });
  const allowed = new Set<string>();
  if (auth.isOriginalSuperAdmin) {
    for (const permission of permissionRows) {
      allowed.add(permissionKey(permission.module, permission.action));
    }
    return allowed;
  }

  for (const permission of permissionRows) {
    if (permission.roleGrants.length > 0) {
      allowed.add(permissionKey(permission.module, permission.action));
    }
  }
  const overrides = await transaction.userPermissionOverride.findMany({
    where: {
      organizationId: auth.organizationId,
      userId: auth.userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      grantedBy: {
        status: UserStatus.ACTIVE,
        deletedAt: null,
        OR: [
          { isOriginalSuperAdmin: true },
          {
            role: {
              permissions: {
                some: {
                  organizationId: auth.organizationId,
                  granted: true,
                  permission: { module: "ACCESS_CONTROL", action: "MANAGE" }
                }
              }
            }
          }
        ]
      }
    },
    select: {
      granted: true,
      permission: { select: { module: true, action: true } }
    }
  });
  for (const override of overrides) {
    const key = permissionKey(override.permission.module, override.permission.action);
    if (override.granted) allowed.add(key);
    else allowed.delete(key);
  }
  return allowed;
}

export async function hasPermission(auth: AuthContext, permission: PermissionKey): Promise<boolean> {
  if (auth.isOriginalSuperAdmin) return true;
  return (await getEffectivePermissions(auth)).has(permissionKey(permission.module, permission.action));
}

export async function getAccessControlOverview(organizationId: string) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const [roleCount, totalEmployees, activeAccounts, suspendedAccounts, pendingInvitations, roles] =
      await Promise.all([
        transaction.role.count({ where: { organizationId } }),
        transaction.employeeProfile.count({
          where: { organizationId, deletedAt: null, user: { deletedAt: null } }
        }),
        transaction.user.count({
          where: {
            organizationId,
            deletedAt: null,
            status: UserStatus.ACTIVE
          }
        }),
        transaction.user.count({
          where: {
            organizationId,
            deletedAt: null,
            status: UserStatus.SUSPENDED
          }
        }),
        transaction.user.count({
          where: {
            organizationId,
            deletedAt: null,
            status: UserStatus.INVITED,
            role: { code: { in: [RoleCode.MANAGER, RoleCode.WORKER, RoleCode.FIELD_WORKER] } }
          }
        }),
        transaction.role.findMany({
          where: { organizationId },
          orderBy: { code: "asc" },
          select: {
            id: true,
            code: true,
            name: true,
            permissions: {
              orderBy: [{ permission: { module: "asc" } }, { permission: { action: "asc" } }],
              select: {
                granted: true,
                permission: { select: { id: true, module: true, action: true, description: true } }
              }
            }
          }
        })
      ]);
    return {
      summary: {
        totalRoles: roleCount,
        totalEmployees,
        activeAccounts,
        suspendedAccounts,
        pendingInvitations
      },
      roles
    };
  });
}

export async function getEmployeePermissionDetails(organizationId: string, employeeId: string, auth: AuthContext) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: {
          deletedAt: null,
          role: { code: { in: [RoleCode.ADMIN, RoleCode.MANAGER, RoleCode.WORKER, RoleCode.FIELD_WORKER] } }
        }
      },
      select: {
        id: true,
        user: {
          select: {
            id: true,
            displayName: true,
            email: true,
            isOriginalSuperAdmin: true,
            role: { select: { code: true } }
          }
        }
      }
    });
    if (!employee) throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "The team member was not found.");
    if (employee.user.isOriginalSuperAdmin) {
      throw new ApiError(403, "ORIGINAL_SUPER_ADMIN_PROTECTED", "The original Super Admin's permissions cannot be changed.");
    }
    if (employee.user.role.code === RoleCode.ADMIN && !auth.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ACCOUNT_PROTECTED", "Only the original Super Admin can manage Admin permissions.");
    }

    const [permissions, overrides] = await Promise.all([
      transaction.permission.findMany({
        orderBy: [{ module: "asc" }, { action: "asc" }],
        select: {
          id: true,
          module: true,
          action: true,
          description: true,
          roleGrants: {
            where: { organizationId, role: { code: employee.user.role.code } },
            select: { granted: true }
          }
        }
      }),
      transaction.userPermissionOverride.findMany({
        where: {
          organizationId,
          userId: employee.user.id,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
        },
        select: {
          id: true,
          permissionId: true,
          granted: true,
          expiresAt: true,
          reason: true,
          grantedBy: { select: { displayName: true } }
        }
      })
    ]);
    const effective = await getEffectivePermissions({
      ...auth,
      userId: employee.user.id,
      role: employee.user.role.code,
      isOriginalSuperAdmin: false
    });
    const overrideByPermission = new Map(overrides.map((override) => [override.permissionId, override]));
    return {
      employee,
      permissions: permissions.map((permission) => {
        const override = overrideByPermission.get(permission.id);
        return {
          id: permission.id,
          module: permission.module,
          action: permission.action,
          description: permission.description,
          roleGranted: permission.roleGrants[0]?.granted ?? false,
          override: override ? {
            granted: override.granted,
            expiresAt: override.expiresAt,
            reason: override.reason,
            grantedBy: override.grantedBy.displayName
          } : null,
          effective: effective.has(permissionKey(permission.module, permission.action))
        };
      })
    };
  });
}

async function assertCanManageAccess(
  transaction: Prisma.TransactionClient,
  auth: AuthContext,
  permission?: PermissionKey
) {
  if (auth.isOriginalSuperAdmin) return;
  const effective = await getEffectivePermissionsInTransaction(transaction, auth);
  if (!effective.has(permissionKey("ACCESS_CONTROL", "MANAGE"))) {
    throw new ApiError(403, "ACCESS_CONTROL_FORBIDDEN", "You are not authorized to manage access control.");
  }
  if (permission && !effective.has(permissionKey(permission.module, permission.action))) {
    throw new ApiError(403, "PERMISSION_GRANT_EXCEEDS_AUTHORITY", "You cannot grant a permission you do not hold.");
  }
}

export async function setRolePermission(
  organizationId: string,
  auth: AuthContext,
  roleCode: RoleCode,
  permission: PermissionKey,
  granted: boolean
) {
  if (roleCode === RoleCode.ADMIN && !auth.isOriginalSuperAdmin) {
    throw new ApiError(403, "ADMIN_ROLE_PROTECTED", "Only the original Super Admin can change the Admin role permissions.");
  }
  if (roleCode !== RoleCode.ADMIN && permission.module === "ACCESS_CONTROL" && permission.action === "MANAGE" && granted) {
    throw new ApiError(403, "ACCESS_CONTROL_ROLE_PROTECTED", "Access control management is reserved for Admins.");
  }
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await assertCanManageAccess(transaction, auth, granted ? permission : undefined);
    const role = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: roleCode } },
      select: { id: true }
    });
    const permissionRow = await transaction.permission.findUnique({
      where: { module_action: { module: permission.module, action: permission.action } },
      select: { id: true }
    });
    if (!role || !permissionRow) {
      throw new ApiError(404, "PERMISSION_NOT_FOUND", "The role or permission was not found.");
    }
    const existing = await transaction.rolePermission.findUnique({
      where: {
        organizationId_roleId_permissionId: {
          organizationId,
          roleId: role.id,
          permissionId: permissionRow.id
        }
      },
      select: { granted: true }
    });
    await transaction.rolePermission.upsert({
      where: {
        organizationId_roleId_permissionId: {
          organizationId,
          roleId: role.id,
          permissionId: permissionRow.id
        }
      },
      create: { organizationId, roleId: role.id, permissionId: permissionRow.id, granted },
      update: { granted }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: auth.userId,
        action: granted ? "ROLE_PERMISSION_GRANTED" : "ROLE_PERMISSION_REVOKED",
        entityType: "ROLE",
        entityId: role.id,
        changes: {
          role: roleCode,
          module: permission.module,
          permissionAction: permission.action,
          previous: existing?.granted ?? false,
          next: granted
        }
      }
    });
    return { role: roleCode, ...permission, granted };
  });
}

export async function restoreRolePermissionDefaults(
  organizationId: string,
  auth: AuthContext,
  roleCode: RoleCode
) {
  if (roleCode === RoleCode.ADMIN && !auth.isOriginalSuperAdmin) {
    throw new ApiError(403, "ADMIN_ROLE_PROTECTED", "Only the original Super Admin can restore Admin role permissions.");
  }
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await assertCanManageAccess(transaction, auth);
    const role = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: roleCode } },
      select: { id: true }
    });
    if (!role) throw new ApiError(404, "ROLE_NOT_FOUND", "The role was not found.");
    const permissions = await transaction.permission.findMany({ select: { id: true, module: true, action: true } });
    const defaultGrants = new Set(defaultRoleGrants[roleCode]);
    await transaction.rolePermission.deleteMany({ where: { organizationId, roleId: role.id } });
    await transaction.rolePermission.createMany({
      data: permissions.map((permission) => ({
        organizationId,
        roleId: role.id,
        permissionId: permission.id,
        granted: defaultGrants.has(permissionKey(permission.module, permission.action))
      }))
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: auth.userId,
        action: "ROLE_PERMISSIONS_RESTORED",
        entityType: "ROLE",
        entityId: role.id,
        changes: { role: roleCode }
      }
    });
    return { role: roleCode, permissions: permissions.length };
  });
}

export async function setEmployeePermissionOverride(
  organizationId: string,
  auth: AuthContext,
  employeeId: string,
  permission: PermissionKey,
  granted: boolean,
  expiresAt: Date | null,
  reason?: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await assertCanManageAccess(transaction, auth, granted ? permission : undefined);
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: {
          deletedAt: null,
          role: { code: { in: [RoleCode.ADMIN, RoleCode.MANAGER, RoleCode.WORKER, RoleCode.FIELD_WORKER] } }
        }
      },
      select: {
        id: true,
        userId: true,
        user: {
          select: {
            displayName: true,
            isOriginalSuperAdmin: true,
            role: { select: { code: true } }
          }
        }
      }
    });
    const permissionRow = await transaction.permission.findUnique({
      where: { module_action: { module: permission.module, action: permission.action } },
      select: { id: true }
    });
    if (!employee || !permissionRow) {
      throw new ApiError(404, "EMPLOYEE_OR_PERMISSION_NOT_FOUND", "The employee or permission was not found.");
    }
    if (employee.user.isOriginalSuperAdmin) {
      throw new ApiError(403, "ORIGINAL_SUPER_ADMIN_PROTECTED", "The original Super Admin's permissions cannot be changed.");
    }
    if (employee.user.role.code === RoleCode.ADMIN && !auth.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ACCOUNT_PROTECTED", "Only the original Super Admin can manage Admin permissions.");
    }
    if (permission.module === "ACCESS_CONTROL" && permission.action === "MANAGE" && granted) {
      throw new ApiError(403, "ACCESS_CONTROL_ROLE_PROTECTED", "Access control management is reserved for Admins.");
    }
    if (employee.userId === auth.userId) {
      throw new ApiError(409, "SELF_PERMISSION_CHANGE_NOT_ALLOWED", "You cannot change your own permissions.");
    }
    const previous = await transaction.userPermissionOverride.findUnique({
      where: {
        organizationId_userId_permissionId: {
          organizationId,
          userId: employee.userId,
          permissionId: permissionRow.id
        }
      },
      select: { granted: true, expiresAt: true }
    });
    const override = await transaction.userPermissionOverride.upsert({
      where: {
        organizationId_userId_permissionId: {
          organizationId,
          userId: employee.userId,
          permissionId: permissionRow.id
        }
      },
      create: {
        organizationId,
        userId: employee.userId,
        permissionId: permissionRow.id,
        granted,
        expiresAt,
        grantedByUserId: auth.userId,
        reason: reason ?? null
      },
      update: {
        granted,
        expiresAt,
        grantedByUserId: auth.userId,
        reason: reason ?? null
      },
      select: { id: true, granted: true, expiresAt: true, reason: true }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: auth.userId,
        action: granted ? "USER_PERMISSION_GRANTED" : "USER_PERMISSION_REVOKED",
        entityType: "EMPLOYEE",
        entityId: employee.id,
        changes: {
          targetUserId: employee.userId,
          targetName: employee.user.displayName,
          module: permission.module,
          permissionAction: permission.action,
          previous: previous ? { granted: previous.granted, expiresAt: previous.expiresAt } : null,
          next: { granted, expiresAt, reason: reason ?? null }
        }
      }
    });
    return override;
  });
}

export async function clearEmployeePermissionOverride(
  organizationId: string,
  auth: AuthContext,
  employeeId: string,
  permissionId: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await assertCanManageAccess(transaction, auth);
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: {
          deletedAt: null,
          role: { code: { in: [RoleCode.ADMIN, RoleCode.MANAGER, RoleCode.WORKER, RoleCode.FIELD_WORKER] } }
        }
      },
      select: {
        id: true,
        userId: true,
        user: {
          select: {
            isOriginalSuperAdmin: true,
            role: { select: { code: true } }
          }
        }
      }
    });
    if (!employee) throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "The team member was not found.");
    if (employee.user.isOriginalSuperAdmin) {
      throw new ApiError(403, "ORIGINAL_SUPER_ADMIN_PROTECTED", "The original Super Admin's permissions cannot be changed.");
    }
    if (employee.user.role.code === RoleCode.ADMIN && !auth.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ACCOUNT_PROTECTED", "Only the original Super Admin can manage Admin permissions.");
    }
    const override = await transaction.userPermissionOverride.findUnique({
      where: {
        organizationId_userId_permissionId: { organizationId, userId: employee.userId, permissionId }
      },
      select: { granted: true, permission: { select: { module: true, action: true } } }
    });
    if (!override) return { restored: true };
    const deleted = await transaction.userPermissionOverride.deleteMany({
      where: { organizationId, userId: employee.userId, permissionId }
    });
    if (deleted.count) {
      await transaction.auditLog.create({
        data: {
          organizationId,
          actorUserId: auth.userId,
          action: "USER_PERMISSION_RESTORED",
          entityType: "EMPLOYEE",
          entityId: employee.id,
          changes: {
            targetUserId: employee.userId,
            module: override.permission.module,
            permissionAction: override.permission.action,
            previous: override.granted,
            next: "ROLE_DEFAULT"
          }
        }
      });
    }
    return { restored: true };
  });
}

export async function listAccessHistory(organizationId: string, page: number, pageSize: number) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const where = {
      organizationId,
      action: {
        in: [
          "ROLE_PERMISSION_GRANTED", "ROLE_PERMISSION_REVOKED",
          "USER_PERMISSION_GRANTED", "USER_PERMISSION_REVOKED",
          "EMPLOYEE_ROLE_CHANGED", "EMPLOYEE_ACTIVATED", "EMPLOYEE_DEACTIVATED", "EMPLOYEE_SESSIONS_REVOKED",
          "ACCOUNT_SUSPENDED", "ACCOUNT_ACTIVATED", "ACCESS_DENIED"
        ]
      }
    };
    const [total, entries] = await Promise.all([
      transaction.auditLog.count({ where }),
      transaction.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          changes: true,
          createdAt: true,
          actorUser: { select: { id: true, displayName: true, email: true } }
        }
      })
    ]);
    return { entries, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  });
}
