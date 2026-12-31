import { z } from "zod";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export const attachmentMetadataSchema = z.object({
  originalName: z.string().trim().min(1).max(255),
  contentType: z.enum([
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf"
  ]),
  sizeBytes: z.number().int().positive().max(MAX_ATTACHMENT_BYTES)
});

export type AttachmentMetadata = z.infer<typeof attachmentMetadataSchema>;
