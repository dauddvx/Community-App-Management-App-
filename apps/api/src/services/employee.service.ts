import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import {
  AssignmentStatus,
  RoleCode,
  UserStatus
} from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import { ApiError } from "../utils/api-error.js";
import { createOpaqueToken } from "../utils/auth-token.js";
import type { AuthContext } from "../types/auth.js";
import { ensureEmailConfigured } from "./email.service.js";
import { resendActivation } from "./auth.service.js";
import type {
  CreateEmployeeInput,
  EmployeeListQuery,
  UpdateEmployeeRoleInput,
  UpdateEmployeeProfileInput
} from "../validators/management.validator.js";

const employeeRoles: RoleCode[] = [
  RoleCode.ADMIN,
  RoleCode.MANAGER,
  RoleCode.WORKER,
  RoleCode.FIELD_WORKER
];

const teamRoles: RoleCode[] = [
  RoleCode.MANAGER,
  RoleCode.WORKER,
  RoleCode.FIELD_WORKER
];

const employeeSelect = {
  id: true,
  employeeNumber: true,
  jobTitle: true,
  department: true,
  isActive: true,
  createdAt: true,
  user: {
    select: {
      id: true,
      email: true,
      displayName: true,
      phone: true,
      status: true,
      isOriginalSuperAdmin: true,
      role: { select: { code: true } }
    }
  }
} as const;

export async function listEmployees(
  organizationId: string,
  query: EmployeeListQuery,
  actor: AuthContext
) {
  const search = query.search?.trim();
  const visibleRoles = actor.role === RoleCode.ADMIN ? employeeRoles : teamRoles;
  const where = {
    organizationId,
    deletedAt: null,
    user: {
      deletedAt: null,
      role: { is: { code: { in: visibleRoles } } },
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { displayName: { contains: search, mode: "insensitive" as const } },
              { email: { contains: search, mode: "insensitive" as const } }
            ]
          }
        : {})
    },
    ...(search
      ? {
          OR: [
            { employeeNumber: { contains: search, mode: "insensitive" as const } },
            { department: { contains: search, mode: "insensitive" as const } },
            { jobTitle: { contains: search, mode: "insensitive" as const } }
          ]
        }
      : {})
  };
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const total = await transaction.employeeProfile.count({ where });
    const employees = await transaction.employeeProfile.findMany({
      where,
      orderBy: [{ user: { displayName: "asc" } }, { employeeNumber: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        ...employeeSelect,
        _count: { select: { taskAssignments: true } }
      }
    });
    return {
      employees,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize)
      }
    };
  });
}

export async function getEmployee(organizationId: string, employeeId: string, actor: AuthContext) {
  const visibleRoles = actor.role === RoleCode.ADMIN ? employeeRoles : teamRoles;
  const employee = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: { deletedAt: null, role: { is: { code: { in: visibleRoles } } } }
      },
      select: {
        ...employeeSelect,
        taskAssignments: {
          orderBy: { assignedAt: "desc" },
          take: 100,
          select: {
            id: true,
            status: true,
            priority: true,
            instructions: true,
            dueAt: true,
            assignedAt: true,
            endedAt: true,
            complaint: {
              select: {
                id: true,
                reference: true,
                title: true,
                status: true,
                priority: true,
                clientProperty: {
                  select: { property: { select: { name: true, code: true } } }
                }
              }
            }
          }
        }
      }
    })
  );
  if (!employee) throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "The team member was not found.");
  const pendingAssignments = employee.taskAssignments.filter(
    (assignment) =>
      assignment.endedAt === null &&
      new Set<AssignmentStatus>([
        AssignmentStatus.ASSIGNED,
        AssignmentStatus.ACCEPTED,
        AssignmentStatus.IN_PROGRESS
      ]).has(assignment.status)
  ).length;
  const completedAssignments = employee.taskAssignments.filter(
    (assignment) => assignment.status === AssignmentStatus.COMPLETED
  ).length;
  return { ...employee, pendingAssignments, completedAssignments };
}

export async function createEmployee(
  organizationId: string,
  actor: AuthContext,
  input: CreateEmployeeInput
) {
  if (actor.role !== RoleCode.ADMIN || (input.role === RoleCode.ADMIN && !actor.isOriginalSuperAdmin)) {
    throw new ApiError(403, "EMPLOYEE_INVITATION_FORBIDDEN", "You are not authorized to invite this account type.");
  }
  ensureEmailConfigured();
  const passwordHash = await bcrypt.hash(createOpaqueToken(), 12);
  const employee = await withOrganizationTransaction(organizationId, async (transaction) => {
    const organization = await transaction.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { slug: true }
    });
    const role = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: input.role } },
      select: { id: true }
    });
    const existingUser = await transaction.user.findUnique({
      where: { organizationId_email: { organizationId, email: input.email } },
      select: { id: true }
    });
    if (!organization || !role) {
      throw new ApiError(500, "EMPLOYEE_CONFIGURATION_ERROR", "Employee registration is not configured for this organization.");
    }
    if (existingUser) {
      throw new ApiError(409, "EMAIL_ALREADY_REGISTERED", "An account with this email already exists in the organization.");
    }
    const user = await transaction.user.create({
      data: {
        organizationId,
        roleId: role.id,
        email: input.email,
        displayName: input.displayName,
        phone: input.phone ?? null,
        passwordHash,
        status: UserStatus.INVITED
      },
      select: { id: true, email: true, role: { select: { code: true } } }
    });
    const profile = await transaction.employeeProfile.create({
      data: {
        organizationId,
        userId: user.id,
        employeeNumber: `EMP-${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
        jobTitle: input.jobTitle ?? null,
        department: input.department ?? null,
        isActive: true
      },
      select: employeeSelect
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        action: "EMPLOYEE_INVITED",
        entityType: "EMPLOYEE",
        entityId: profile.id,
        changes: {
          email: user.email,
          role: user.role.code,
          department: profile.department,
          jobTitle: profile.jobTitle
        }
      }
    });
    return { profile, organizationSlug: organization.slug };
  });

  await resendActivation({
    organizationSlug: employee.organizationSlug,
    email: employee.profile.user.email
  });
  return employee.profile;
}

export async function resendEmployeeActivation(
  organizationId: string,
  actor: AuthContext,
  employeeId: string
) {
  const activation = await withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: {
          status: { in: [UserStatus.INVITED, UserStatus.INVITATION_REVOKED] },
          deletedAt: null,
          role: { is: { code: { in: actor.isOriginalSuperAdmin ? employeeRoles : teamRoles } } }
        }
      },
      select: { id: true, user: { select: { id: true, email: true, status: true, role: { select: { code: true } } } } }
    });
    if (!employee) {
      throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "An employee with a pending activation was not found.");
    }
    if (employee.user.role.code === RoleCode.ADMIN && !actor.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ACCOUNT_PROTECTED", "Only the original Super Admin can manage Admin invitations.");
    }
    if (actor.role === RoleCode.MANAGER && employee.user.role.code === RoleCode.MANAGER) {
      throw new ApiError(403, "FORBIDDEN", "Managers cannot resend another manager's activation.");
    }
    const organization = await transaction.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { slug: true }
    });
    if (!organization) throw new ApiError(404, "ORGANIZATION_NOT_FOUND", "The organization was not found.");
    if (employee.user.status === UserStatus.INVITATION_REVOKED) {
      await transaction.user.update({
        where: { id: employee.user.id },
        data: { status: UserStatus.INVITED }
      });
    }
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        action: "EMPLOYEE_INVITATION_RESENT",
        entityType: "EMPLOYEE",
        entityId: employee.id,
        changes: { email: employee.user.email, role: employee.user.role.code }
      }
    });
    return { email: employee.user.email, organizationSlug: organization.slug };
  });
  await resendActivation(activation);
}

export async function revokeEmployeeInvitation(
  organizationId: string,
  actor: AuthContext,
  employeeId: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: {
          status: UserStatus.INVITED,
          deletedAt: null,
          role: { is: { code: { in: actor.isOriginalSuperAdmin ? employeeRoles : teamRoles } } }
        }
      },
      select: {
        id: true,
        userId: true,
        user: { select: { email: true, role: { select: { code: true } } } }
      }
    });
    if (!employee) {
      throw new ApiError(409, "EMPLOYEE_INVITATION_NOT_PENDING", "Only a pending employee invitation can be revoked.");
    }
    if (employee.user.role.code === RoleCode.ADMIN && !actor.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ACCOUNT_PROTECTED", "Only the original Super Admin can manage Admin invitations.");
    }
    const now = new Date();
    await transaction.oneTimeToken.updateMany({
      where: {
        organizationId,
        userId: employee.userId,
        purpose: "ACCOUNT_ACTIVATION",
        consumedAt: null
      },
      data: { consumedAt: now }
    });
    await transaction.user.update({
      where: { id: employee.userId },
      data: { status: UserStatus.INVITATION_REVOKED, authVersion: { increment: 1 } }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        action: "EMPLOYEE_INVITATION_REVOKED",
        entityType: "EMPLOYEE",
        entityId: employee.id,
        changes: { email: employee.user.email, role: employee.user.role.code }
      }
    });
    return { id: employee.id, status: UserStatus.INVITATION_REVOKED };
  });
}

export async function updateEmployeeRole(
  organizationId: string,
  actor: AuthContext,
  employeeId: string,
  input: UpdateEmployeeRoleInput
) {
  await withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE
    `;
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: {
          deletedAt: null,
          role: { is: { code: { in: actor.isOriginalSuperAdmin ? employeeRoles : teamRoles } } }
        }
      },
      select: {
        id: true,
        userId: true,
        user: {
          select: {
            isOriginalSuperAdmin: true,
            roleId: true,
            role: { select: { code: true } }
          }
        }
      }
    });
    if (!employee) throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "The team member was not found.");
    if (employee.user.isOriginalSuperAdmin) {
      throw new ApiError(403, "ORIGINAL_SUPER_ADMIN_PROTECTED", "The original Super Admin's role cannot be changed.");
    }
    if ((employee.user.role.code === RoleCode.ADMIN || input.role === RoleCode.ADMIN) && !actor.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ROLE_PROTECTED", "Only the original Super Admin can assign or change Admin roles.");
    }
    if (employee.userId === actor.userId) {
      throw new ApiError(409, "SELF_ROLE_CHANGE_NOT_ALLOWED", "You cannot change your own role.");
    }
    if (employee.user.role.code === input.role) {
      return;
    }
    const role = await transaction.role.findUnique({
      where: { organizationId_code: { organizationId, code: input.role } },
      select: { id: true }
    });
    if (!role) {
      throw new ApiError(500, "EMPLOYEE_CONFIGURATION_ERROR", "Employee roles are not configured.");
    }
    const now = new Date();
    await transaction.user.update({
      where: { id: employee.userId },
      data: { roleId: role.id, authVersion: { increment: 1 } }
    });
    await transaction.refreshToken.updateMany({
      where: { organizationId, userId: employee.userId, revokedAt: null },
      data: { revokedAt: now }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        action: "EMPLOYEE_ROLE_CHANGED",
        entityType: "EMPLOYEE",
        entityId: employee.id,
        changes: { targetUserId: employee.userId, from: employee.user.role.code, to: input.role }
      }
    });
  });
  return getEmployee(organizationId, employeeId, actor);
}

export async function updateEmployeeProfile(
  organizationId: string,
  actor: AuthContext,
  employeeId: string,
  input: UpdateEmployeeProfileInput
) {
  const visibleRoles = actor.role === RoleCode.ADMIN ? employeeRoles : teamRoles;
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: { deletedAt: null, role: { is: { code: { in: visibleRoles } } } }
      },
      select: {
        id: true,
        jobTitle: true,
        department: true,
        userId: true,
        user: {
          select: {
            displayName: true,
            phone: true,
            isOriginalSuperAdmin: true,
            role: { select: { code: true } }
          }
        }
      }
    });
    if (!employee) throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "The team member was not found.");
    if (employee.user.isOriginalSuperAdmin) {
      throw new ApiError(403, "ORIGINAL_SUPER_ADMIN_PROTECTED", "The original Super Admin's profile is protected.");
    }
    if (employee.user.role.code === RoleCode.ADMIN && !actor.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ACCOUNT_PROTECTED", "Only the original Super Admin can edit Admin profiles.");
    }
    if (actor.role === RoleCode.MANAGER && employee.user.role.code === RoleCode.MANAGER) {
      throw new ApiError(403, "FORBIDDEN", "Managers cannot update another manager's profile.");
    }

    const updatedUser = await transaction.user.update({
      where: { id: employee.userId },
      data: {
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {})
      },
      select: { id: true, email: true, displayName: true, phone: true, status: true }
    });
    const updatedProfile = await transaction.employeeProfile.update({
      where: { id: employee.id },
      data: {
        ...(input.jobTitle !== undefined ? { jobTitle: input.jobTitle } : {}),
        ...(input.department !== undefined ? { department: input.department } : {})
      },
      select: {
        id: true,
        employeeNumber: true,
        jobTitle: true,
        department: true,
        isActive: true,
        user: { select: { id: true, email: true, displayName: true, phone: true, status: true } }
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        action: "EMPLOYEE_PROFILE_UPDATED",
        entityType: "EMPLOYEE",
        entityId: employee.id,
        changes: {
          from: {
            displayName: employee.user.displayName,
            phone: employee.user.phone,
            jobTitle: employee.jobTitle,
            department: employee.department
          },
          to: input
        }
      }
    });
    return updatedProfile;
  });
}

export async function setEmployeeStatus(
  organizationId: string,
  actor: AuthContext,
  employeeId: string,
  status: "ACTIVE" | "SUSPENDED"
) {
  const visibleRoles = actor.role === RoleCode.ADMIN ? employeeRoles : teamRoles;
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: { deletedAt: null, role: { is: { code: { in: visibleRoles } } } }
      },
      select: {
        id: true,
        isActive: true,
        userId: true,
        user: {
          select: {
            email: true,
            status: true,
            isOriginalSuperAdmin: true,
            role: { select: { code: true } }
          }
        }
      }
    });
    if (!employee) throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "The team member was not found.");
    if (employee.user.isOriginalSuperAdmin) {
      throw new ApiError(403, "ORIGINAL_SUPER_ADMIN_PROTECTED", "The original Super Admin cannot be suspended or deactivated.");
    }
    if (employee.user.role.code === RoleCode.ADMIN && !actor.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ACCOUNT_PROTECTED", "Only the original Super Admin can change Admin account status.");
    }
    if (actor.role === RoleCode.MANAGER && employee.user.role.code === RoleCode.MANAGER) {
      throw new ApiError(403, "FORBIDDEN", "Managers cannot change another manager's account status.");
    }
    if (employee.user.status === UserStatus.INVITED) {
      throw new ApiError(409, "EMPLOYEE_INVITATION_PENDING", "The employee must activate their account before changing its status.");
    }
    if (status === "SUSPENDED" && employee.user.status !== UserStatus.SUSPENDED) {
      if (employee.user.role.code === RoleCode.ADMIN) {
        const activeAdmins = await transaction.user.count({
          where: {
            organizationId,
            status: UserStatus.ACTIVE,
            deletedAt: null,
            role: { code: RoleCode.ADMIN }
          }
        });
        if (activeAdmins <= 1) {
          throw new ApiError(409, "LAST_ACTIVE_ADMIN", "The organization must retain an active administrator.");
        }
      }
      const activeAssignments = await transaction.taskAssignment.count({
        where: {
          organizationId,
          employeeProfileId: employee.id,
          endedAt: null,
          status: { in: [AssignmentStatus.ASSIGNED, AssignmentStatus.ACCEPTED, AssignmentStatus.IN_PROGRESS] }
        }
      });
      if (activeAssignments > 0) {
        throw new ApiError(409, "EMPLOYEE_HAS_ACTIVE_TASKS", "Reassign or complete the employee's active tasks before deactivation.");
      }
    }

    const previousStatus = employee.user.status;
    await transaction.employeeProfile.update({
      where: { id: employee.id },
      data: { isActive: status === "ACTIVE" }
    });
    const updatedUser = await transaction.user.update({
      where: { id: employee.userId },
      data: {
        status,
        ...(status === "SUSPENDED" && previousStatus !== UserStatus.SUSPENDED
          ? { authVersion: { increment: 1 } }
          : {})
      },
      select: { id: true, email: true, displayName: true, status: true }
    });
    if (status === "SUSPENDED" && previousStatus !== UserStatus.SUSPENDED) {
      await transaction.refreshToken.updateMany({
        where: { organizationId, userId: employee.userId, revokedAt: null },
        data: { revokedAt: new Date() }
      });
    }
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        action: status === "ACTIVE" ? "EMPLOYEE_ACTIVATED" : "EMPLOYEE_DEACTIVATED",
        entityType: "EMPLOYEE",
        entityId: employee.id,
        changes: { from: previousStatus, to: status }
      }
    });
    return { ...updatedUser, isActive: status === "ACTIVE" };
  });
}

export async function revokeEmployeeSessions(
  organizationId: string,
  actor: AuthContext,
  employeeId: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: employeeId,
        organizationId,
        deletedAt: null,
        user: {
          deletedAt: null,
          isOriginalSuperAdmin: false,
          role: { code: { in: actor.isOriginalSuperAdmin ? employeeRoles : teamRoles } }
        }
      },
      select: {
        id: true,
        userId: true,
        user: { select: { displayName: true, role: { select: { code: true } } } }
      }
    });
    if (!employee) throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "The team member was not found.");
    if (employee.user.role.code === RoleCode.ADMIN && !actor.isOriginalSuperAdmin) {
      throw new ApiError(403, "ADMIN_ACCOUNT_PROTECTED", "Only the original Super Admin can revoke Admin sessions.");
    }
    const now = new Date();
    await transaction.user.update({
      where: { id: employee.userId },
      data: { authVersion: { increment: 1 } }
    });
    const revoked = await transaction.refreshToken.updateMany({
      where: { organizationId, userId: employee.userId, revokedAt: null },
      data: { revokedAt: now }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: actor.userId,
        action: "EMPLOYEE_SESSIONS_REVOKED",
        entityType: "EMPLOYEE",
        entityId: employee.id,
        changes: {
          targetUserId: employee.userId,
          targetName: employee.user.displayName,
          sessionCount: revoked.count
        }
      }
    });
    return { employeeId: employee.id, revokedSessions: revoked.count };
  });
}
