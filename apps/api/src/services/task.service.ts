import {
  AssignmentStatus,
  ComplaintStatus,
  TaskHistoryEventType
} from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import { ApiError } from "../utils/api-error.js";
import { notifyClientOfComplaintStatus } from "./complaint-notifications.service.js";

type StaffTaskStatus = "ACCEPTED" | "IN_PROGRESS" | "COMPLETED";

export async function updateAssignedTask(
  organizationId: string,
  userId: string,
  assignmentId: string,
  status: StaffTaskStatus,
  note?: string
): Promise<{ assignmentId: string; complaintId: string; status: AssignmentStatus; complaintStatus: ComplaintStatus }> {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: { organizationId, userId, isActive: true, deletedAt: null },
      select: { id: true }
    });
    if (!employee) {
      throw new ApiError(404, "TASK_NOT_FOUND", "The assigned task was not found.");
    }

    const assignment = await transaction.taskAssignment.findFirst({
      where: { id: assignmentId, organizationId, employeeProfileId: employee.id, endedAt: null },
      include: { complaint: { select: { id: true, status: true } } }
    });
    if (!assignment) {
      throw new ApiError(404, "TASK_NOT_FOUND", "The assigned task was not found.");
    }

    const allowedTransitions: Record<StaffTaskStatus, AssignmentStatus[]> = {
      ACCEPTED: [AssignmentStatus.ASSIGNED],
      IN_PROGRESS: [AssignmentStatus.ASSIGNED, AssignmentStatus.ACCEPTED],
      COMPLETED: [AssignmentStatus.IN_PROGRESS]
    };
    if (!allowedTransitions[status].includes(assignment.status)) {
      throw new ApiError(409, "INVALID_TASK_TRANSITION", "The task cannot transition to the requested status.");
    }
    if (status === "COMPLETED" && (!note || note.trim().length < 10)) {
      throw new ApiError(400, "WORK_SUMMARY_REQUIRED", "A work summary of at least 10 characters is required to resolve a complaint.");
    }
    const complaintStatus = status === "IN_PROGRESS"
      ? ComplaintStatus.IN_PROGRESS
      : status === "COMPLETED"
        ? ComplaintStatus.RESOLVED
        : assignment.complaint.status;
    if (
      (status === "IN_PROGRESS" &&
        !new Set<ComplaintStatus>([ComplaintStatus.ASSIGNED, ComplaintStatus.IN_PROGRESS]).has(assignment.complaint.status)) ||
      (status === "COMPLETED" && assignment.complaint.status !== ComplaintStatus.IN_PROGRESS)
    ) {
      throw new ApiError(409, "INVALID_COMPLAINT_TRANSITION", "The complaint cannot transition to the requested status.");
    }
    if (status === "COMPLETED") {
      const policy = await transaction.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: {
          requireBeforeMaintenancePhoto: true,
          requireAfterMaintenancePhoto: true
        }
      });
      const evidenceKinds = new Set((await transaction.complaintAttachment.findMany({
        where: {
          organizationId,
          taskAssignmentId: assignment.id,
          deletedAt: null,
          kind: { in: ["BEFORE_MAINTENANCE", "AFTER_MAINTENANCE"] }
        },
        select: { kind: true }
      })).map(({ kind }) => kind));
      if (
        (policy.requireBeforeMaintenancePhoto && !evidenceKinds.has("BEFORE_MAINTENANCE")) ||
        (policy.requireAfterMaintenancePhoto && !evidenceKinds.has("AFTER_MAINTENANCE"))
      ) {
        throw new ApiError(
          409,
          "MAINTENANCE_EVIDENCE_REQUIRED",
          "Upload the required maintenance evidence photos before resolving this task."
        );
      }
    }
    const now = new Date();
    const updatedAssignment = await transaction.taskAssignment.updateMany({
      where: {
        id: assignment.id,
        organizationId,
        employeeProfileId: employee.id,
        status: assignment.status,
        endedAt: null
      },
      data: {
        status,
        ...(status === "COMPLETED" ? { endedAt: now } : {})
      }
    });
    if (updatedAssignment.count !== 1) {
      throw new ApiError(409, "TASK_CHANGED", "The task changed before the update could be applied.");
    }

    if (complaintStatus !== assignment.complaint.status) {
      const updatedComplaint = await transaction.complaint.updateMany({
        where: {
          id: assignment.complaint.id,
          organizationId,
          status: assignment.complaint.status
        },
        data: {
          status: complaintStatus,
          ...(complaintStatus === ComplaintStatus.RESOLVED ? { resolvedAt: now } : {})
        }
      });
      if (updatedComplaint.count !== 1) {
        throw new ApiError(409, "COMPLAINT_CHANGED", "The complaint changed before the task update could be applied.");
      }
    }

    if (complaintStatus !== assignment.complaint.status) {
      await transaction.taskHistory.create({
        data: {
          organizationId,
          complaintId: assignment.complaint.id,
          actorUserId: userId,
          assignmentId: assignment.id,
          eventType: status === "IN_PROGRESS"
            ? TaskHistoryEventType.WORK_STARTED
            : TaskHistoryEventType.RESOLVED,
          fromStatus: assignment.complaint.status,
          toStatus: complaintStatus,
          note: note || null
        }
      });
      await notifyClientOfComplaintStatus(transaction, assignment.complaint.id, complaintStatus);
    } else if (status === "ACCEPTED") {
      await transaction.taskHistory.create({
        data: {
          organizationId,
          complaintId: assignment.complaint.id,
          actorUserId: userId,
          assignmentId: assignment.id,
          eventType: TaskHistoryEventType.ACKNOWLEDGED,
          fromStatus: assignment.complaint.status,
          toStatus: assignment.complaint.status,
          note: "Maintenance assignment accepted."
        }
      });
    }
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "TASK_STATUS_CHANGED",
        entityType: "TASK_ASSIGNMENT",
        entityId: assignment.id,
        changes: {
          from: assignment.status,
          to: status,
          complaintStatus,
          note: note ?? null
        }
      }
    });

    const updated = await transaction.taskAssignment.findUniqueOrThrow({
      where: { id: assignment.id },
      select: { id: true, status: true }
    });
    return {
      assignmentId: updated.id,
      complaintId: assignment.complaint.id,
      status: updated.status,
      complaintStatus
    };
  });
}

export async function getMaintenanceEvidencePolicy(organizationId: string) {
  return withOrganizationTransaction(organizationId, (transaction) =>
    transaction.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: {
        requireBeforeMaintenancePhoto: true,
        requireAfterMaintenancePhoto: true
      }
    })
  );
}

export async function updateMaintenanceEvidencePolicy(
  organizationId: string,
  actorUserId: string,
  input: {
    requireBeforeMaintenancePhoto?: boolean;
    requireAfterMaintenancePhoto?: boolean;
  }
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const policy = await transaction.organization.update({
      where: { id: organizationId },
      data: input,
      select: {
        requireBeforeMaintenancePhoto: true,
        requireAfterMaintenancePhoto: true
      }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId,
        action: "MAINTENANCE_EVIDENCE_POLICY_UPDATED",
        entityType: "ORGANIZATION",
        entityId: organizationId,
        changes: input
      }
    });
    return policy;
  });
}

export async function addTaskWorkRemark(
  organizationId: string,
  userId: string,
  assignmentId: string,
  note: string
) {
  return withOrganizationTransaction(organizationId, async (transaction) => {
    const employee = await transaction.employeeProfile.findFirst({
      where: {
        organizationId,
        userId,
        isActive: true,
        deletedAt: null,
        user: { status: "ACTIVE", deletedAt: null }
      },
      select: { id: true }
    });
    if (!employee) throw new ApiError(404, "TASK_NOT_FOUND", "The assigned task was not found.");
    const assignment = await transaction.taskAssignment.findFirst({
      where: {
        id: assignmentId,
        organizationId,
        employeeProfileId: employee.id,
        endedAt: null,
        status: AssignmentStatus.IN_PROGRESS,
        complaint: { status: ComplaintStatus.IN_PROGRESS, deletedAt: null }
      },
      select: { id: true, complaintId: true, complaint: { select: { status: true } } }
    });
    if (!assignment) {
      throw new ApiError(409, "TASK_NOT_IN_PROGRESS", "Work remarks can only be added to an in-progress task.");
    }

    const history = await transaction.taskHistory.create({
      data: {
        organizationId,
        complaintId: assignment.complaintId,
        assignmentId: assignment.id,
        actorUserId: userId,
        eventType: TaskHistoryEventType.WORK_NOTE,
        fromStatus: assignment.complaint.status,
        toStatus: assignment.complaint.status,
        note
      },
      select: { id: true, eventType: true, note: true, createdAt: true }
    });
    await transaction.auditLog.create({
      data: {
        organizationId,
        actorUserId: userId,
        action: "TASK_WORK_REMARK_ADDED",
        entityType: "TASK_ASSIGNMENT",
        entityId: assignment.id,
        changes: { note }
      }
    });
    return history;
  });
}
