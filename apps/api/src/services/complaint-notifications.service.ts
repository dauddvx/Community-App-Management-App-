import { ComplaintStatus, NotificationType } from "../generated/prisma/client.js";
import type { Prisma } from "../generated/prisma/client.js";

const publicStatusLabels: Record<ComplaintStatus, string> = {
  SUBMITTED: "Submitted",
  UNDER_REVIEW: "Under review",
  ASSIGNED: "Assigned to maintenance staff",
  IN_PROGRESS: "In progress",
  RESOLVED: "Resolved and awaiting verification",
  VERIFIED: "Verified",
  CLOSED: "Closed",
  REOPENED: "Reopened",
  REJECTED: "Rejected"
};

export async function notifyClientOfComplaintStatus(
  transaction: Prisma.TransactionClient,
  complaintId: string,
  status: ComplaintStatus
): Promise<void> {
  const complaint = await transaction.complaint.findUniqueOrThrow({
    where: { id: complaintId },
    select: {
      id: true,
      reference: true,
      organizationId: true,
      clientProperty: { select: { clientProfile: { select: { userId: true } } } }
    }
  });

  await transaction.notification.create({
    data: {
      organizationId: complaint.organizationId,
      recipientUserId: complaint.clientProperty.clientProfile.userId,
      type: NotificationType.COMPLAINT_UPDATE,
      title: `Complaint ${complaint.reference} updated`,
      body: `Your complaint status is now: ${publicStatusLabels[status]}.`,
      resourceType: "COMPLAINT",
      resourceId: complaint.id
    }
  });
}
