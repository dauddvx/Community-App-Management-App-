import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { fileTypeFromBuffer } from "file-type";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/api-error.js";

const MAX_IMAGE_BYTES = env.COMPLAINT_MAX_IMAGE_BYTES;
const MAX_IMAGES_PER_REQUEST = 5;
const allowedImageTypes = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"]
]);
const allowedImageExtensions = new Map([
  ["image/jpeg", new Set([".jpg", ".jpeg"])],
  ["image/png", new Set([".png"])],
  ["image/webp", new Set([".webp"])]
]);

export type PrivateImageResource = "complaints" | "violations";

export interface StoredPrivateImage {
  storageKey: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
}

function storageRoot(): string {
  const webPublic = resolve(dirname(fileURLToPath(import.meta.url)), "../../../web/public");
  return validatePrivateStorageRoot(
    env.COMPLAINT_STORAGE_DIR ?? resolve(process.cwd(), "uploads"),
    webPublic
  );
}

export function validatePrivateStorageRoot(configuredRoot: string, webPublic: string): string {
  const root = resolve(configuredRoot);
  const publicRelativePath = relative(resolve(webPublic), root);
  if (
    publicRelativePath === "" ||
    (!publicRelativePath.startsWith(`..${sep}`) && publicRelativePath !== "..") ||
    isAbsolute(publicRelativePath)
  ) {
    throw new ApiError(500, "INVALID_PRIVATE_STORAGE", "Private image storage must be outside the public web directory.");
  }
  return root;
}

function storagePath(storageKey: string): string {
  const root = storageRoot();
  const path = resolve(root, ...storageKey.split("/"));
  const fromRoot = relative(root, path);
  if (fromRoot.startsWith(`..${sep}`) || fromRoot === ".." || isAbsolute(fromRoot)) {
    throw new ApiError(500, "INVALID_PRIVATE_STORAGE_KEY", "The stored image path is invalid.");
  }
  return path;
}

function safeOriginalName(name: string): string {
  const normalized = name.normalize("NFC").replace(/[\\/\u0000-\u001f\u007f]/g, "_").trim();
  return (normalized || "image").slice(0, 255);
}

export async function storePrivateImages(
  organizationId: string,
  resource: PrivateImageResource,
  resourceId: string,
  files: Express.Multer.File[]
): Promise<StoredPrivateImage[]> {
  if (files.length > MAX_IMAGES_PER_REQUEST) {
    throw new ApiError(400, "TOO_MANY_ATTACHMENTS", `A request can include at most ${MAX_IMAGES_PER_REQUEST} images.`);
  }
  const stored: StoredPrivateImage[] = [];

  try {
    for (const file of files) {
      if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
        throw new ApiError(
          400,
          "INVALID_ATTACHMENT_SIZE",
          `Each image must be between 1 byte and ${(MAX_IMAGE_BYTES / (1024 * 1024)).toFixed(1)} MB.`
        );
      }
      const detectedType = await fileTypeFromBuffer(file.buffer);
      const extension = detectedType && allowedImageTypes.get(detectedType.mime);
      const fileExtensions = detectedType && allowedImageExtensions.get(detectedType.mime);
      if (
        !detectedType ||
        !extension ||
        file.mimetype !== detectedType.mime ||
        !fileExtensions?.has(extname(file.originalname).toLowerCase())
      ) {
        throw new ApiError(400, "INVALID_ATTACHMENT_TYPE", "Only valid JPEG, PNG, and WebP images are accepted.");
      }

      const storageKey = `${organizationId}/${resource}/${resourceId}/${randomUUID()}.${extension}`;
      const path = storagePath(storageKey);
      await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
      await writeFile(path, file.buffer, { flag: "wx", mode: 0o600 });
      stored.push({
        storageKey,
        originalName: safeOriginalName(file.originalname),
        contentType: detectedType.mime,
        sizeBytes: file.size
      });
    }
    return stored;
  } catch (error) {
    await removePrivateImages(stored);
    throw error;
  }
}

export async function removePrivateImages(images: Array<Pick<StoredPrivateImage, "storageKey">>): Promise<void> {
  const cleanupResults = await Promise.allSettled(images.map((image) => unlink(storagePath(image.storageKey))));
  for (const result of cleanupResults) {
    if (result.status === "rejected" && (result.reason as NodeJS.ErrnoException).code !== "ENOENT") {
      logger.error("Unable to remove an uncommitted private image", {
        errorName: result.reason instanceof Error ? result.reason.name : "UnknownError"
      });
    }
  }
}

export async function readPrivateImage(
  storageKey: string,
  contentType: string
): Promise<{ bytes: Buffer; extension: string }> {
  const extension = allowedImageTypes.get(contentType);
  if (!extension) {
    throw new ApiError(500, "INVALID_ATTACHMENT_METADATA", "The stored image type is invalid.");
  }
  try {
    return { bytes: await readFile(storagePath(storageKey)), extension };
  } catch (error) {
    logger.error("Private image could not be read from storage", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    throw new ApiError(503, "ATTACHMENT_UNAVAILABLE", "The image is temporarily unavailable.");
  }
}
