import { Router } from "express";
import { authenticate, authorizePermission, getAuthContext } from "../middleware/auth.middleware.js";
import { getComplaintImage } from "../services/complaint-attachments.service.js";
import { validateRequest } from "../validators/request.validator.js";
import { complaintAttachmentSchema } from "../validators/complaint.validator.js";

const router = Router();
router.use(authenticate, authorizePermission);

router.get(
  "/:complaintId/attachments/:attachmentId",
  validateRequest(complaintAttachmentSchema),
  async (request, response) => {
    const { organizationId, userId, role } = getAuthContext(request);
    const validated = response.locals.validatedRequest as {
      params: { complaintId: string; attachmentId: string };
    };
    const image = await getComplaintImage(
      organizationId,
      userId,
      role,
      validated.params.complaintId,
      validated.params.attachmentId
    );
    response
      .set("Content-Type", image.contentType)
      .set("Content-Disposition", `inline; filename="complaint-image.${image.extension}"`)
      .set("Cache-Control", "private, no-store")
      .set("Cross-Origin-Resource-Policy", "same-site")
      .set("X-Content-Type-Options", "nosniff")
      .send(image.bytes);
  }
);

export { router as complaintRouter };
