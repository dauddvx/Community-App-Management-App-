import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { fileTypeFromBuffer } from "file-type";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/api-error.js";

const acceptedTypes = new Map([
  ["application/pdf", { extension: "pdf", allowedExtensions: [".pdf"] }],
  ["image/jpeg", { extension: "jpg", allowedExtensions: [".jpg", ".jpeg"] }],
  ["image/png", { extension: "png", allowedExtensions: [".png"] }],
  ["image/webp", { extension: "webp", allowedExtensions: [".webp"] }]
]);

export interface StoredBillingAttachment {
  storageKey: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
}

function storageRoot(): string {
  const webPublic = resolve(dirname(fileURLToPath(import.meta.url)), "../../../web/public");
  const root = resolve(env.BILLING_STORAGE_DIR ?? resolve(process.cwd(), "uploads", "billing"));
  const relativePath = relative(resolve(webPublic), root);
  if (
    relativePath === "" ||
    (!relativePath.startsWith(`..${sep}`) && relativePath !== "..") ||
    isAbsolute(relativePath)
  ) {
    throw new ApiError(500, "INVALID_BILLING_STORAGE", "Billing attachments must be stored outside the public web directory.");
  }
  return root;
}

function storagePath(storageKey: string): string {
  const root = storageRoot();
  const path = resolve(root, ...storageKey.split("/"));
  const relativePath = relative(root, path);
  if (relativePath.startsWith(`..${sep}`) || relativePath === ".." || isAbsolute(relativePath)) {
    throw new ApiError(500, "INVALID_BILLING_STORAGE_KEY", "The stored billing attachment path is invalid.");
  }
  return path;
}

function safeOriginalName(name: string): string {
  return name.normalize("NFC").replace(/[\\/\u0000-\u001f\u007f]/g, "_").trim().slice(0, 255) || "attachment";
}

export async function storeBillingAttachments(
  organizationId: string,
  invoiceId: string,
  files: Express.Multer.File[]
): Promise<StoredBillingAttachment[]> {
  const stored: StoredBillingAttachment[] = [];
  try {
    for (const file of files) {
      if (file.size <= 0 || file.size > env.BILLING_MAX_ATTACHMENT_BYTES) {
        throw new ApiError(
          413,
          "BILLING_ATTACHMENT_TOO_LARGE",
          `Each attachment must not exceed ${(env.BILLING_MAX_ATTACHMENT_BYTES / (1024 * 1024)).toFixed(1)} MB.`
        );
      }
      const detected = await fileTypeFromBuffer(file.buffer);
      const type = detected && acceptedTypes.get(detected.mime);
      if (
        !detected ||
        !type ||
        file.mimetype !== detected.mime ||
        !type.allowedExtensions.includes(extname(file.originalname).toLowerCase())
      ) {
        throw new ApiError(400, "INVALID_BILLING_ATTACHMENT", "Only valid PDF, JPEG, PNG, and WebP files are accepted.");
      }
      const storageKey = `${organizationId}/${invoiceId}/${randomUUID()}.${type.extension}`;
      const path = storagePath(storageKey);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, file.buffer, { flag: "wx", mode: 0o600 });
      stored.push({
        storageKey,
        originalName: safeOriginalName(file.originalname),
        contentType: detected.mime,
        sizeBytes: file.size
      });
    }
    return stored;
  } catch (error) {
    await removeBillingAttachments(stored);
    throw error;
  }
}

export async function removeBillingAttachments(
  attachments: Array<Pick<StoredBillingAttachment, "storageKey">>
): Promise<void> {
  const results = await Promise.allSettled(attachments.map(({ storageKey }) => unlink(storagePath(storageKey))));
  for (const result of results) {
    if (result.status === "rejected" && (result.reason as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.error("Unable to remove an uncommitted invoice attachment", {
        errorName: result.reason instanceof Error ? result.reason.name : "UnknownError"
      });
    }
  }
}

export async function readBillingAttachment(storageKey: string): Promise<Buffer> {
  try {
    return await readFile(storagePath(storageKey));
  } catch (error) {
    logger.error("Invoice attachment could not be read from storage", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    throw new ApiError(503, "BILLING_ATTACHMENT_UNAVAILABLE", "The invoice attachment is temporarily unavailable.");
  }
}
