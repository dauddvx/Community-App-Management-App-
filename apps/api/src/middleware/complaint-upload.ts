import multer, { MulterError } from "multer";
import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { ApiError } from "../utils/api-error.js";

const MAX_IMAGE_BYTES = env.COMPLAINT_MAX_IMAGE_BYTES;
const MAX_IMAGE_COUNT = 5;
const allowedDeclaredTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

const parseImages = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: MAX_IMAGE_COUNT,
    fields: 12,
    fieldSize: 10_000
  },
  fileFilter: (_request, file, callback) => {
    if (!allowedDeclaredTypes.has(file.mimetype)) {
      callback(new ApiError(400, "INVALID_ATTACHMENT_TYPE", "Only JPEG, PNG, and WebP images are accepted."));
      return;
    }
    callback(null, true);
  }
}).array("images", MAX_IMAGE_COUNT);

export const complaintImagesUpload: RequestHandler = (request, response, next) => {
  parseImages(request, response, (error) => {
    if (error instanceof MulterError) {
      const tooLarge = error.code === "LIMIT_FILE_SIZE";
      next(new ApiError(
        tooLarge ? 413 : 400,
        tooLarge ? "ATTACHMENT_TOO_LARGE" : "INVALID_MULTIPART_REQUEST",
        tooLarge
          ? `Each image must not exceed ${(MAX_IMAGE_BYTES / (1024 * 1024)).toFixed(1)} MB.`
          : "The uploaded images exceed the allowed count or request limits."
      ));
      return;
    }
    next(error);
  });
};

export function getUploadedImages(request: Express.Request): Express.Multer.File[] {
  return Array.isArray(request.files) ? request.files : [];
}
