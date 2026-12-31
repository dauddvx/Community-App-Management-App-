ALTER TYPE "ComplaintAttachmentKind" ADD VALUE 'BEFORE_MAINTENANCE';
ALTER TYPE "ComplaintAttachmentKind" ADD VALUE 'AFTER_MAINTENANCE';
ALTER TYPE "ComplaintAttachmentKind" ADD VALUE 'COMPLAINT_EVIDENCE';
ALTER TYPE "ComplaintAttachmentKind" ADD VALUE 'ADDITIONAL_EVIDENCE';

ALTER TABLE "organizations"
  ADD COLUMN "require_before_maintenance_photo" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "require_after_maintenance_photo" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "task_assignments"
  ADD CONSTRAINT "task_assignments_organization_id_id_complaint_id_key"
  UNIQUE ("organization_id", "id", "complaint_id");

ALTER TABLE "complaint_attachments"
  ADD COLUMN "task_assignment_id" UUID,
  ADD COLUMN "content_hash" CHAR(64);

ALTER TABLE "complaint_attachments"
  ADD CONSTRAINT "complaint_attachments_organization_task_complaint_fkey"
  FOREIGN KEY ("organization_id", "task_assignment_id", "complaint_id")
  REFERENCES "task_assignments" ("organization_id", "id", "complaint_id")
  ON DELETE RESTRICT
  ON UPDATE CASCADE;

CREATE INDEX "complaint_attachments_organization_task_kind_created_idx"
  ON "complaint_attachments" ("organization_id", "task_assignment_id", "kind", "created_at");

CREATE UNIQUE INDEX "complaint_attachments_organization_task_hash_kind_key"
  ON "complaint_attachments" ("organization_id", "task_assignment_id", "content_hash", "kind");
