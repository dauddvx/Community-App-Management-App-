import { createHash } from "node:crypto";
import type { ComplaintAttachmentKind, RoleCode } from "../generated/prisma/client.js";
import { withOrganizationTransaction } from "../config/prisma.js";
import { ApiError } from "../utils/api-error.js";
import {
  readPrivateImage,
  removePrivateImages,
  storePrivateImages
} from "./private-image-storage.service.js";

export interface StoredComplaintImage {
  storageKey: string;
  originalName: string;
  contentType: string;
  kind: ComplaintAttachmentKind;
  sizeBytes: number;
  contentHash: string;
}

export async function storeComplaintImages(
  organizationId: string,
  complaintId: string,
  files: Express.Multer.File[],
  kind: ComplaintAttachmentKind
): Promise<StoredComplaintImage[]> {
  const images = await storePrivateImages(organizationId, "complaints", complaintId, files);
  return images.map((image, index) => ({
    ...image,
    kind,
    contentHash: createHash("sha256").update(files[index]!.buffer).digest("hex")
  }));
}

export async function removeStoredComplaintImages(
  images: Array<Pick<StoredComplaintImage, "storageKey">>
): Promise<void> {
  await removePrivateImages(images);
}

export async function getComplaintImage(
  organizationId: string,
  userId: string,
  role: RoleCode,
  complaintId: string,
  attachmentId: string
): Promise<{ bytes: Buffer; contentType: string; extension: string }> {
  const attachment = await withOrganizationTransaction(organizationId, (transaction) =>
    transaction.complaintAttachment.findFirst({
      where: {
        id: attachmentId,
        complaintId,
        organizationId,
        deletedAt: null,
        complaint: {
          deletedAt: null,
          ...(role === "CLIENT"
            ? { clientProperty: { clientProfile: { userId, deletedAt: null } } }
            : {}),
          ...(role === "WORKER" || role === "FIELD_WORKER"
            ? {
                assignments: {
                  some: {
                    employeeProfile: { userId, isActive: true, deletedAt: null },
                    status: { not: "CANCELLED" }
                  }
                }
              }
            : {})
        }
      },
      select: { storageKey: true, contentType: true }
    })
  );
  if (!attachment) {
    throw new ApiError(404, "ATTACHMENT_NOT_FOUND", "The complaint attachment was not found.");
  }

  const image = await readPrivateImage(attachment.storageKey, attachment.contentType);
  return { ...image, contentType: attachment.contentType };
}
