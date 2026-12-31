import { randomUUID } from "node:crypto";
import {
  AssignmentStatus,
  ComplaintAttachmentKind,
  ComplaintStatus,
  NotificationType,
  RoleCode,
  TaskHistoryEventType,
  UserStatus
} from "../generated/prisma/client.js";
import type { Prisma } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import { ApiError } from "../utils/api-error.js";
import type {
  AddComplaintRemarkInput,
  AssignComplaintInput,
  ChangeComplaintPriorityInput,
  ChangeComplaintStatusInput,
  ComplaintListQuery,
  CreateComplaintInput
} from "../validators/complaint.validator.js";
import {
  removeStoredComplaintImages,
  storeComplaintImages
} from "./complaint-attachments.service.js";
import { notifyClientOfComplaintStatus } from "./complaint-notifications.service.js";

const complaintListSelect = {
  id: true,
  reference: true,
  title: true,
  status: true,
  priority: true,
  createdAt: true,
  category: { select: { id: true, name: true } },
  clientProperty: {
    select: {
      property: { select: { id: true, code: true, name: true } },
      clientProfile: {
        select: { user: { select: { id: true, displayName: true, email: true } } }
      }
    }
  },
  assignments: {
    where: { endedAt: null },
    orderBy: { assignedAt: "desc" as const },
    take: 1,
    select: {
      id: true,
      status: true,
      dueAt: true,
      employeeProfile: {
        select: { user: { select: { displayName: true } } }
      }
    }
  }
} as const;

const complaintDetailSelect = {
  id: true,
  reference: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  submittedAt: true,
  resolvedAt: true,
  closedAt: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { id: true, name: true, description: true } },
  clientProperty: {
    select: {
      property: {
        select: {
          id: true,
          code: true,
          name: true,
          addressLine1: true,
          addressLine2: true,
          city: true,
          region: true,
          postalCode: true
        }
      },
      clientProfile: {
        select: {
          user: { select: { id: true, displayName: true, email: true, phone: true } }
        }
      }
    }
  },
  assignments: {
    orderBy: { assignedAt: "desc" as const },
    select: {
      id: true,
      status: true,
      priority: true,
      instructions: true,
      dueAt: true,
      assignedAt: true,
      endedAt: true,
      employeeProfile: {
        select: {
          id: true,
          jobTitle: true,
          department: true,
          user: { select: { id: true, displayName: true, email: true, phone: true } }
        }
      }
    }
  },
  attachments: {
    where: { deletedAt: null },
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      taskAssignmentId: true,
      originalName: true,
      contentType: true,
      kind: true,
      sizeBytes: true,
      createdAt: true
    }
  },
  history: {
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      eventType: true,
      assignmentId: true,
      fromStatus: true,
      toStatus: true,
      note: true,
      createdAt: true,
      actor: { select: { displayName: true } }
    }
  }
} as const;

const clientComplaintDetailSelect = {
  ...complaintDetailSelect,
  assignments: {
    orderBy: { assignedAt: "desc" as const },
    select: {
      id: true,
      status: true,
      priority: true,
      instructions: true,
      dueAt: true,
      assignedAt: true,
      endedAt: true,
      employeeProfile: {
        select: {
          id: true,
          jobTitle: true,
          user: { select: { displayName: true } }
        }
      }
    }
  }
} as const;

const staffComplaintDetailSelect = {
  ...complaintDetailSelect,
  clientProperty: {
    select: {
      property: {
        select: {
          id: true,
          code: true,
          name: true,
          addressLine1: true,
          addressLine2: true,
          city: true,
          region: true,
          postalCode: true
        }
      },
      clientProfile: {
        select: { user: { select: { displayName: true } } }
      }
    }
  }
} as const;

function createReference(complaintId: string): string {
  const suffix = complaintId.replaceAll("-", "").slice(-23).toUpperCase();
  return `CMP-${new Date().getUTCFullYear()}-${suffix}`;
}

function complaintDateFilter(query: ComplaintListQuery): Prisma.DateTimeFilter | undefined {
  if (!query.from && !query.to) return undefined;
  return {
    ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
    ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {})
  };
}

function adminComplaintWhere(
  organizationId: string,
  query: ComplaintListQuery
): Prisma.ComplaintWhereInput {
  const search = query.search?.trim();
  return {
    organizationId,
    deletedAt: null,
    ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.priority ? { priority: query.priority } : {}),
    ...(complaintDateFilter(query) ? { createdAt: complaintDateFilter(query) } : {}),
    ...(search
      ? {
          OR: [
            { reference: { contains: search, mode: "insensitive" } },
            { title: { contains: search, mode: "insensitive" } },
            {
              clientProperty: {
                property: { name: { contains: search, mode: "insensitive" } }
              }
            },
            {
              clientProperty: {
                clientProfile: {
                  user: { displayName: { contains: search, mode: "insensitive" } }
                }
              }
            }
          ]
        }
      : {})
  };
}

export async function listAdminComplaints(
  organizationId: string,
  query: ComplaintListQuery
) {
  const where = adminComplaintWhere(organizationId, query);
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const total = await transaction.complaint.count({ where });
    const complaints = await transaction.complaint.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: complaintListSelect
    });
    return {
      complaints,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize)
      }
    };
  });
}

export async function listClientComplaints(
  organizationId: string,
  userId: string,
  query: ComplaintListQuery
) {
  const where: Prisma.ComplaintWhereInput = {
    ...adminComplaintWhere(organizationId, query),
    clientProperty: { clientProfile: { userId, deletedAt: null } }
  };
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const total = await transaction.complaint.count({ where });
    const complaints = await transaction.complaint.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: complaintListSelect
    });
    return {
      complaints,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize)
      }
    };
  });
}

export async function listComplaintCategories(organizationId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.complaintCategory.findMany({
      where: { organizationId, isActive: true, deletedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true }
    })
  );
}

export async function listMaintenanceStaff(organizationId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.employeeProfile.findMany({
      where: {
        organizationId,
        isActive: true,
        deletedAt: null,
        user: {
          status: UserStatus.ACTIVE,
          deletedAt: null,
          role: { is: { code: { in: [RoleCode.WORKER, RoleCode.FIELD_WORKER] } } }
        }
      },
      orderBy: { user: { displayName: "asc" } },
      select: {
        id: true,
        jobTitle: true,
        department: true,
        user: { select: { displayName: true, email: true } }
      }
    })
  );
}

export async function createClientComplaint(
  organizationId: string,
  userId: string,
  input: CreateComplaintInput,
  files: Express.Multer.File[]
) {
  const ownership = await withOrganizationTransaction(organizationId, async (transaction) => {
    const clientProperty = await transaction.clientProperty.findFirst({
      where: {
        organizationId,
        propertyId: input.propertyId,
        clientProfile: { userId, deletedAt: null },
        property: { isActive: true, deletedAt: null }
      },
      select: { id: true }
    });
    const category = await transaction.complaintCategory.findFirst({
      where: { id: input.categoryId, organizationId, isActive: true, deletedAt: null },
      select: { id: true }
    });
    if (!clientProperty) {
      throw new ApiError(404, "PROPERTY_NOT_FOUND", "The selected property is not available to this account.");
    }
    if (!category) {
      throw new ApiError(400, "INVALID_COMPLAINT_CATEGORY", "The selected complaint category is not available.");
    }
    return clientProperty.id;
  });

  const complaintId = randomUUID();
  const storedImages = await storeComplaintImages(
    organizationId,
    complaintId,
    files,
    ComplaintAttachmentKind.SUBMISSION
  );

  try {
    return await withOrganizationTransaction(organizationId, async (transaction) => {
      const currentClientProperty = await transaction.clientProperty.findFirst({
        where: {
          id: ownership,
          organizationId,
          clientProfile: { userId, deletedAt: null },
          property: { isActive: true, deletedAt: null }
        },
        select: { id: true }
      });
      const currentCategory = await transaction.complaintCategory.findFirst({
        where: { id: input.categoryId, organizationId, isActive: true, deletedAt: null },
        select: { id: true }
      });
      if (!currentClientProperty || !currentCategory) {
        throw new ApiError(409, "COMPLAINT_INPUT_CHANGED", "The selected property or category is no longer available.");
      }

      const complaint = await transaction.complaint.create({
        data: {
          id: complaintId,
          organizationId,
          reference: createReference(complaintId),
          clientPropertyId: currentClientProperty.id,
          categoryId: currentCategory.id,
          title: input.title,
          description: input.description,
          priority: input.priority
        },
        select: { id: true, reference: true, status: true, priority: true, createdAt: true }
      });
      await transaction.taskHistory.create({
        data: {
          organizationId,
          complaintId,
          actorUserId: userId,
          fromStatus: null,
          toStatus: ComplaintStatus.SUBMITTED
        }
      });
      if (storedImages.length) {
        await transaction.complaintAttachment.createMany({
          data: storedImages.map((image) => ({
            organizationId,
            complaintId,
            uploadedByUserId: userId,
            ...image
          }))
        });
      }
      return complaint;
    });
  } catch (error) {
    await removeStoredComplaintImages(storedImages);
    throw error;
  }
}

export async function getAdminComplaint(
  organizationId: string,
  complaintId: string
) {
  const complaint = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.complaint.findFirst({
      where: { id: complaintId, organizationId, deletedAt: null },
      select: {
        ...complaintDetailSelect,
        remarks: {
          orderBy: { createdAt: "asc" as const },
          select: {
            id: true,
            body: true,
            createdAt: true,
            author: { select: { displayName: true } }
          }
        }
      }
    })
  );
  if (!complaint) throw new ApiError(404, "COMPLAINT_NOT_FOUND", "The complaint was not found.");
  return complaint;
}

export async function getClientComplaint(
  organizationId: string,
  userId: string,
  complaintId: string
) {
  const complaint = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.complaint.findFirst({
      where: {
        id: complaintId,
        organizationId,
        deletedAt: null,
        clientProperty: { clientProfile: { userId, deletedAt: null } }
      },
      select: clientComplaintDetailSelect
    })
  );
  if (!complaint) throw new ApiError(404, "COMPLAINT_NOT_FOUND", "The complaint was not found.");
  return complaint;
}

export async function getStaffComplaint(
  organizationId: string,
  userId: string,
  complaintId: string
) {
  const result = await withOrganizationTransaction(organizationId, async (transaction) => {
    const [complaint, evidencePolicy] = await Promise.all([
      transaction.complaint.findFirst({
        where: {
          id: complaintId,
          organizationId,
          deletedAt: null,
          assignments: {
            some: {
              employeeProfile: { userId, isActive: true, deletedAt: null },
              status: { not: AssignmentStatus.CANCELLED }
            }
          }
        },
        select: {
          ...staffComplaintDetailSelect,
          assignments: {
            where: { employeeProfile: { userId } },
            orderBy: { assignedAt: "desc" },
            select: {
              id: true,
              status: true,
              priority: true,
              instructions: true,
              dueAt: true,
              assignedAt: true,
              endedAt: true,
              employeeProfile: {
                select: {
                  id: true,
                  jobTitle: true,
                  department: true,
                  user: { select: { displayName: true } }
                }
              }
            }
          }
        }
      }),
      transaction.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: {
          requireBeforeMaintenancePhoto: true,
          requireAfterMaintenancePhoto: true
        }
      })
    ]);
    return { complaint, evidencePolicy };
  });
  const { complaint, evidencePolicy } = result;
  if (!complaint) throw new ApiError(404, "TASK_NOT_FOUND", "The assigned task was not found.");
  return { ...complaint, evidencePolicy };
}

export async function assignComplaint(
  organizationId: string,
  actorUserId: string,
  complaintId: string,
  input: AssignComplaintInput
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM complaints
      WHERE organization_id = ${organizationId}::uuid AND id = ${complaintId}::uuid
      FOR UPDATE
    `;
    const complaint = await transaction.complaint.findFirst({
      where: { id: complaintId, organizationId, deletedAt: null },
      select: {
        id: true,
        reference: true,
        status: true,
        priority: true,
        clientProperty: { select: { clientProfile: { select: { userId: true } } } }
      }
    });
    if (!complaint) throw new ApiError(404, "COMPLAINT_NOT_FOUND", "The complaint was not found.");
    const assignableStatuses = new Set<ComplaintStatus>([
      ComplaintStatus.UNDER_REVIEW,
      ComplaintStatus.REOPENED,
      ComplaintStatus.ASSIGNED,
      ComplaintStatus.IN_PROGRESS
    ]);
    if (!assignableStatuses.has(complaint.status)) {
      throw new ApiError(409, "INVALID_COMPLAINT_TRANSITION", "The complaint must be under review or reopened before assignment.");
    }

    const employee = await transaction.employeeProfile.findFirst({
      where: {
        id: input.employeeProfileId,
        organizationId,
        isActive: true,
        deletedAt: null,
        user: {
          status: UserStatus.ACTIVE,
          deletedAt: null,
          role: { is: { code: { in: [RoleCode.WORKER, RoleCode.FIELD_WORKER] } } }
        }
      },
      select: { id: true, userId: true }
    });
    if (!employee) {
      throw new ApiError(404, "EMPLOYEE_NOT_FOUND", "The maintenance employee was not found.");
    }
    const previousAssignment = await transaction.taskAssignment.findFirst({
      where: { organizationId, complaintId, endedAt: null },
      orderBy: { assignedAt: "desc" },
      select: { id: true, employeeProfileId: true }
    });
    if (previousAssignment?.employeeProfileId === employee.id) {
      throw new ApiError(409, "EMPLOYEE_ALREADY_ASSIGNED", "This employee is already assigned to the complaint.");
    }

    const now = new Date();
    if (previousAssignment) {
      await transaction.taskAssignment.update({
        where: { id: previousAssignment.id },
        data: { status: AssignmentStatus.CANCELLED, endedAt: now }
      });
    }
    const dueAt = input.dueAt ? new Date(input.dueAt) : null;
    if (dueAt && dueAt <= now) {
      throw new ApiError(400, "INVALID_TASK_DEADLINE", "The assignment deadline must be in the future.");
    }
    const priority = input.priority ?? complaint.priority;
    const assignment = await transaction.taskAssignment.create({
      data: {
        organizationId,
        complaintId,
        employeeProfileId: employee.id,
        assignedByUserId: actorUserId,
        status: AssignmentStatus.ASSIGNED,
        priority,
        instructions: input.instructions ?? null,
        dueAt
      },
      select: { id: true, status: true, priority: true, instructions: true, dueAt: true, assignedAt: true }
    });
    if (complaint.status !== ComplaintStatus.ASSIGNED || complaint.priority !== priority) {
      await transaction.complaint.update({
        where: { id: complaintId },
        data: { status: ComplaintStatus.ASSIGNED, priority }
      });
    }
    await transaction.taskHistory.create({
      data: {
        organizationId,
        complaintId,
        actorUserId,
        assignmentId: assignment.id,
        eventType: previousAssignment
          ? TaskHistoryEventType.REASSIGNED
          : TaskHistoryEventType.ASSIGNED,
        fromStatus: complaint.status,
        toStatus: ComplaintStatus.ASSIGNED,
        note: previousAssignment ? "Maintenance assignment updated." : "Assigned to maintenance staff."
      }
    });
    await notifyClientOfComplaintStatus(transaction, complaintId, ComplaintStatus.ASSIGNED);
    await transaction.notification.create({
      data: {
        organizationId,
        recipientUserId: employee.userId,
        type: NotificationType.TASK_ASSIGNMENT,
        title: `New task: ${complaint.reference}`,
        body: "A maintenance complaint has been assigned to you.",
        resourceType: "COMPLAINT",
        resourceId: complaintId
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "COMPLAINT_ASSIGNED",
        entityType: "COMPLAINT",
        entityId: complaintId,
        changes: {
          previousEmployeeProfileId: previousAssignment?.employeeProfileId ?? null,
          employeeProfileId: employee.id,
          priority,
          instructions: input.instructions ?? null,
          dueAt
        }
      }
    });
    return { ...assignment, complaintId, employeeProfileId: employee.id };
  });
}

export async function changeComplaintPriority(
  organizationId: string,
  actorUserId: string,
  complaintId: string,
  input: ChangeComplaintPriorityInput
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM complaints
      WHERE organization_id = ${organizationId}::uuid AND id = ${complaintId}::uuid
      FOR UPDATE
    `;
    const complaint = await transaction.complaint.findFirst({
      where: { id: complaintId, organizationId, deletedAt: null },
      select: { id: true, priority: true }
    });
    if (!complaint) throw new ApiError(404, "COMPLAINT_NOT_FOUND", "The complaint was not found.");
    const updated = await transaction.complaint.update({
      where: { id: complaint.id },
      data: { priority: input.priority },
      select: { id: true, reference: true, priority: true }
    });
    await transaction.taskAssignment.updateMany({
      where: {
        organizationId,
        complaintId: complaint.id,
        endedAt: null,
        status: { not: AssignmentStatus.CANCELLED }
      },
      data: { priority: input.priority }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "COMPLAINT_PRIORITY_CHANGED",
        entityType: "COMPLAINT",
        entityId: complaint.id,
        changes: { from: complaint.priority, to: input.priority }
      }
    });
    return updated;
  });
}

export async function changeComplaintStatus(
  organizationId: string,
  actorUserId: string,
  complaintId: string,
  input: ChangeComplaintStatusInput
) {
  const allowedTransitions: Record<ChangeComplaintStatusInput["status"], ComplaintStatus[]> = {
    UNDER_REVIEW: [ComplaintStatus.SUBMITTED],
    REJECTED: [ComplaintStatus.SUBMITTED, ComplaintStatus.UNDER_REVIEW, ComplaintStatus.REOPENED],
    CLOSED: [ComplaintStatus.VERIFIED],
    REOPENED: [ComplaintStatus.RESOLVED, ComplaintStatus.VERIFIED, ComplaintStatus.CLOSED]
  };

  return withOrganizationTransaction(organizationId, async (transaction) => {
    await transaction.$queryRaw`
      SELECT id FROM complaints
      WHERE organization_id = ${organizationId}::uuid AND id = ${complaintId}::uuid
      FOR UPDATE
    `;
    const complaint = await transaction.complaint.findFirst({
      where: { id: complaintId, organizationId, deletedAt: null },
      select: { id: true, status: true, reference: true }
    });
    if (!complaint) throw new ApiError(404, "COMPLAINT_NOT_FOUND", "The complaint was not found.");
    const nextStatus = input.status as ComplaintStatus;
    if (!allowedTransitions[input.status].includes(complaint.status)) {
      throw new ApiError(409, "INVALID_COMPLAINT_TRANSITION", "The complaint cannot transition to the requested status.");
    }

    const now = new Date();
    if (input.status === "REOPENED" || input.status === "REJECTED") {
      await transaction.taskAssignment.updateMany({
        where: {
          organizationId,
          complaintId,
          endedAt: null,
          status: { not: AssignmentStatus.CANCELLED }
        },
        data: { status: AssignmentStatus.CANCELLED, endedAt: now }
      });
    }
    const updated = await transaction.complaint.update({
      where: { id: complaint.id },
      data: {
        status: nextStatus,
        ...(input.status === "CLOSED" ? { closedAt: now } : {}),
        ...(input.status === "REOPENED" ? { resolvedAt: null, closedAt: null } : {})
      },
      select: { id: true, reference: true, status: true, closedAt: true, resolvedAt: true }
    });
    await transaction.taskHistory.create({
      data: {
        organizationId,
        complaintId,
        actorUserId,
        fromStatus: complaint.status,
        toStatus: nextStatus
      }
    });
    await notifyClientOfComplaintStatus(transaction, complaintId, nextStatus);
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "COMPLAINT_STATUS_CHANGED",
        entityType: "COMPLAINT",
        entityId: complaint.id,
        changes: { from: complaint.status, to: nextStatus }
      }
    });
    return updated;
  });
}

export async function addInternalComplaintRemark(
  organizationId: string,
  actorUserId: string,
  complaintId: string,
  input: AddComplaintRemarkInput
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const complaint = await transaction.complaint.findFirst({
      where: { id: complaintId, organizationId, deletedAt: null },
      select: { id: true }
    });
    if (!complaint) throw new ApiError(404, "COMPLAINT_NOT_FOUND", "The complaint was not found.");
    const remark = await transaction.complaintRemark.create({
      data: { organizationId, complaintId, authorUserId: actorUserId, body: input.body },
      select: {
        id: true,
        body: true,
        createdAt: true,
        author: { select: { displayName: true } }
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "COMPLAINT_INTERNAL_REMARK_ADDED",
        entityType: "COMPLAINT",
        entityId: complaint.id
      }
    });
    return remark;
  });
}

export async function listClientNotifications(organizationId: string, userId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.notification.findMany({
      where: {
        organizationId,
        recipientUserId: userId,
        type: { in: [NotificationType.COMPLAINT_UPDATE, NotificationType.VIOLATION_NOTICE] }
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        title: true,
        body: true,
        resourceType: true,
        resourceId: true,
        readAt: true,
        createdAt: true
      }
    })
  );
}

export async function listStaffNotifications(organizationId: string, userId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.notification.findMany({
      where: {
        organizationId,
        recipientUserId: userId,
        type: NotificationType.TASK_ASSIGNMENT
      },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        title: true,
        body: true,
        resourceType: true,
        resourceId: true,
        readAt: true,
        createdAt: true
      }
    })
  );
}

export async function addTaskEvidenceImages(
  organizationId: string,
  userId: string,
  assignmentId: string,
  files: Express.Multer.File[],
  kind: ComplaintAttachmentKind
) {
  const assignment = await withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        organizationId,
        userId,
        isActive: true,
        deletedAt: null,
        user: { status: UserStatus.ACTIVE, deletedAt: null }
      },
      select: { id: true }
    });
    if (!employee) throw new ApiError(404, "TASK_NOT_FOUND", "The assigned task was not found.");
    const task = await transaction.taskAssignment.findFirst({
      where: {
        id: assignmentId,
        organizationId,
        employeeProfileId: employee.id,
        endedAt: null,
        status: AssignmentStatus.IN_PROGRESS,
        complaint: { status: ComplaintStatus.IN_PROGRESS, deletedAt: null }
      },
      select: { id: true, complaintId: true }
    });
    if (!task) throw new ApiError(404, "TASK_NOT_FOUND", "The assigned task was not found.");
    return task;
  });

  const storedImages = await storeComplaintImages(
    organizationId,
    assignment.complaintId,
    files,
    kind
  );
  try {
    const result = await withOrganizationTransaction(organizationId, async (transaction) => {
      const stillAssigned = await transaction.taskAssignment.findFirst({
        where: {
          id: assignment.id,
          organizationId,
          complaintId: assignment.complaintId,
          endedAt: null,
          status: AssignmentStatus.IN_PROGRESS,
          employeeProfile: { userId },
          complaint: { status: ComplaintStatus.IN_PROGRESS, deletedAt: null }
        },
        select: { id: true }
      });
      if (!stillAssigned) throw new ApiError(409, "TASK_CHANGED", "The task is no longer assigned to this employee.");
      if (storedImages.length) {
        await transaction.complaintAttachment.createMany({
          data: storedImages.map((image) => ({
            organizationId,
            complaintId: assignment.complaintId,
            taskAssignmentId: assignment.id,
            uploadedByUserId: userId,
            ...image
          })),
          skipDuplicates: true
        });
      }
      const images = await transaction.complaintAttachment.findMany({
        where: {
          organizationId,
          complaintId: assignment.complaintId,
          taskAssignmentId: assignment.id,
          kind,
          contentHash: { in: storedImages.map((image) => image.contentHash) }
        },
        select: {
          id: true,
          taskAssignmentId: true,
          storageKey: true,
          contentHash: true,
          originalName: true,
          contentType: true,
          kind: true,
          sizeBytes: true,
          createdAt: true
        }
      });
      const receivedHashes = new Set(storedImages.map((image) => image.contentHash));
      if (images.length < receivedHashes.size) {
        throw new ApiError(409, "PHOTO_UPLOAD_CONFLICT", "One or more photos conflict with existing task evidence.");
      }
      const stagedKeys = new Set(storedImages.map((image) => image.storageKey));
      return {
        persistedStorageKeys: images
          .map((image) => image.storageKey)
          .filter((storageKey) => stagedKeys.has(storageKey)),
        attachments: images.map(({ storageKey: _storageKey, contentHash: _contentHash, ...image }) => image)
      };
    });
    const persistedStorageKeys = new Set(result.persistedStorageKeys);
    await removeStoredComplaintImages(
      storedImages.filter((image) => !persistedStorageKeys.has(image.storageKey))
    );
    return result.attachments;
  } catch (error) {
    await removeStoredComplaintImages(storedImages);
    throw error;
  }
}
