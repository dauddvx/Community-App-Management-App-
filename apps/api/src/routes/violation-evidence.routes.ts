import { Router } from "express";
import {
  authenticate,
  authorizePermission,
  getAuthContext,
  requireRole
} from "../middleware/auth.middleware.js";
import { RoleCode } from "../generated/prisma/client.js";
import { getViolationEvidence } from "../services/violation.service.js";
import { validateRequest } from "../validators/request.validator.js";
import { violationAttachmentSchema } from "../validators/management.validator.js";

const router = Router();
router.use(authenticate, authorizePermission, requireRole(
  RoleCode.ADMIN,
  RoleCode.MANAGER,
  RoleCode.CLIENT,
  RoleCode.FIELD_WORKER
));

router.get(
  "/:violationId/attachments/:attachmentId",
  validateRequest(violationAttachmentSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { violationId: string; attachmentId: string };
    };
    const image = await getViolationEvidence(
      organizationId,
      userId,
      role,
      validated.params.violationId,
      validated.params.attachmentId
    );
    response
      .set("Content-Type", image.contentType)
      .set("Content-Disposition", `inline; filename="violation-evidence.${image.extension}"`)
      .set("Cache-Control", "private, no-store")
      .set("Cross-Origin-Resource-Policy", "same-site")
      .set("X-Content-Type-Options", "nosniff")
      .send(image.bytes);
  }
);

export { router as violationEvidenceRouter };
