import multer, { MulterError } from "multer";
import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { ApiError } from "../utils/api-error.js";

const allowedTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const maxFiles = 5;

const parseAttachments = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.BILLING_MAX_ATTACHMENT_BYTES,
    files: maxFiles,
    fields: 2,
    fieldSize: 10_000
  },
  fileFilter: (_request, file, callback) => {
    if (!allowedTypes.has(file.mimetype)) {
      callback(new ApiError(400, "INVALID_BILLING_ATTACHMENT", "Only PDF, JPEG, PNG, and WebP files are accepted."));
      return;
    }
    callback(null, true);
  }
}).array("attachments", maxFiles);

export const billingAttachmentsUpload: RequestHandler = (request, response, next) => {
  parseAttachments(request, response, (error) => {
    if (error instanceof MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      next(new ApiError(
        tooLarge ? 413 : 400,
        tooLarge ? "BILLING_ATTACHMENT_TOO_LARGE" : "INVALID_MULTIPART_REQUEST",
        tooLarge
          ? `Each attachment must not exceed ${(env.BILLING_MAX_ATTACHMENT_BYTES / (1024 * 1024)).toFixed(1)} MB.`
          : "The attachments exceed the allowed count or request limits."
      ));
      return;
    }
    next(error);
  });
};

export function getUploadedBillingAttachments(request: Express.Request): Express.Multer.File[] {
  return Array.isArray(request.files) ? request.files : [];
}
