import {
  ComplaintStatus,
  RoleCode,
  UserStatus as UserStatusEnum
} from "../generated/prisma/client.js";
import type { UserStatus } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import { ApiError } from "../utils/api-error.js";
import { notifyClientOfComplaintStatus } from "./complaint-notifications.service.js";

export async function updateAccountStatus(
  organizationId: string,
  actorUserId: string,
  actorRole: RoleCode,
  targetUserId: string,
  status: "ACTIVE" | "SUSPENDED"
): Promise<{ id: string; email: string; status: UserStatus }> {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE
    `;
    const target = await transaction.user.findFirst({
      where: { id: targetUserId, organizationId, deletedAt: null },
      include: { role: { select: { code: true } } }
    });
    if (!target) {
      throw new ApiError(404, "USER_NOT_FOUND", "The user was not found.");
    }
    if (target.isOriginalSuperAdmin) {
      throw new ApiError(403, "ORIGINAL_SUPER_ADMIN_PROTECTED", "The original Super Admin cannot be suspended or deactivated.");
    }
    if (
      actorRole === RoleCode.MANAGER &&
      (target.role.code === RoleCode.ADMIN || target.role.code === RoleCode.MANAGER)
    ) {
      throw new ApiError(403, "FORBIDDEN", "Managers cannot change administrator or manager accounts.");
    }
    if (target.id === actorUserId) {
      throw new ApiError(409, "SELF_STATUS_CHANGE_NOT_ALLOWED", "Administrators cannot change their own account status.");
    }
    if (
      status === UserStatusEnum.SUSPENDED &&
      target.role.code === RoleCode.ADMIN &&
      target.status === UserStatusEnum.ACTIVE
    ) {
      const activeAdmins = await transaction.user.count({
        where: {
          organizationId,
          status: UserStatusEnum.ACTIVE,
          deletedAt: null,
          role: { code: RoleCode.ADMIN }
        }
      });
      if (activeAdmins <= 1) {
        throw new ApiError(409, "LAST_ACTIVE_ADMIN", "The organization must retain an active administrator.");
      }
    }

    const updated = await transaction.user.update({
      where: { id: target.id },
      data: {
        status,
        ...(status === UserStatusEnum.SUSPENDED && target.status !== UserStatusEnum.SUSPENDED
          ? { authVersion: { increment: 1 } }
          : {})
      },
      select: { id: true, email: true, status: true }
    });
    if (status === UserStatusEnum.SUSPENDED && target.status !== UserStatusEnum.SUSPENDED) {
      await transaction.refreshToken.updateMany({
        where: { organizationId, userId: target.id, revokedAt: null },
        data: { revokedAt: new Date() }
      });
    }
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: status === UserStatusEnum.SUSPENDED ? "ACCOUNT_SUSPENDED" : "ACCOUNT_ACTIVATED",
        entityType: "USER",
        entityId: updated.id,
        changes: { from: target.status, to: status }
      }
    });
    return updated;
  });
}

export async function listAdminClients(
  organizationId: string,
  query: { search?: string; page: number; pageSize: number }
) {
  const search = query.search?.trim();
  const where = {
    organizationId,
    deletedAt: null,
    role: { code: RoleCode.CLIENT },
    clientProfile: { is: { deletedAt: null } },
    ...(search
      ? {
          OR: [
            { displayName: { contains: search, mode: "insensitive" as const } },
            { email: { contains: search, mode: "insensitive" as const } },
            {
              clientProfile: {
                is: { clientNumber: { contains: search, mode: "insensitive" as const } }
              }
            }
          ]
        }
      : {})
  };
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const total = await transaction.user.count({ where });
    const clients = await transaction.user.findMany({
      where,
      orderBy: [{ displayName: "asc" }, { email: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        displayName: true,
        email: true,
        phone: true,
        status: true,
        createdAt: true,
        clientProfile: {
          select: {
            id: true,
            clientNumber: true,
            clientProperties: {
              orderBy: { isPrimary: "desc" },
              select: {
                isPrimary: true,
                property: { select: { id: true, code: true, name: true, city: true } }
              }
            }
          }
        }
      }
    });
    return {
      clients,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize)
      }
    };
  });
}

export async function verifyResolvedComplaint(
  organizationId: string,
  actorUserId: string,
  complaintId: string
): Promise<{ id: string; status: ComplaintStatus }> {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM complaints
      WHERE organization_id = ${organizationId}::uuid AND id = ${complaintId}::uuid
      FOR UPDATE
    `;
    const complaint = await transaction.complaint.findFirst({
      where: { id: complaintId, organizationId, deletedAt: null },
      select: { id: true, status: true }
    });
    if (!complaint) {
      throw new ApiError(404, "COMPLAINT_NOT_FOUND", "The complaint was not found.");
    }
    if (complaint.status !== ComplaintStatus.RESOLVED) {
      throw new ApiError(409, "COMPLAINT_NOT_RESOLVED", "Only resolved complaints can be verified.");
    }

    const updated = await transaction.complaint.updateMany({
      where: { id: complaintId, organizationId, status: ComplaintStatus.RESOLVED },
      data: { status: ComplaintStatus.VERIFIED }
    });
    if (updated.count !== 1) {
      throw new ApiError(409, "COMPLAINT_CHANGED", "The complaint changed before verification.");
    }
    await transaction.taskHistory.create({
      data: {
        organizationId,
        complaintId,
        actorUserId,
        fromStatus: ComplaintStatus.RESOLVED,
        toStatus: ComplaintStatus.VERIFIED,
        note: "Resolution verified by an administrator."
      }
    });
    await notifyClientOfComplaintStatus(transaction, complaintId, ComplaintStatus.VERIFIED);
    return { id: complaintId, status: ComplaintStatus.VERIFIED };
  });
}
