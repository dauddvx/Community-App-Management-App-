-- Add complaint-level bill verification while retaining legacy monthly invoices.
-- CreateEnum
CREATE TYPE "InvoiceSource" AS ENUM ('MONTHLY', 'COMPLAINT');

-- CreateEnum
CREATE TYPE "InvoiceChargeType" AS ENUM ('SERVICE', 'LABOUR', 'MATERIAL', 'ADDITIONAL');

-- CreateEnum
CREATE TYPE "InvoiceVerificationEvent" AS ENUM ('CREATED', 'UPDATED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED', 'ISSUED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "InvoiceStatus" ADD VALUE 'PENDING_VERIFICATION';
ALTER TYPE "InvoiceStatus" ADD VALUE 'APPROVED';
ALTER TYPE "InvoiceStatus" ADD VALUE 'REJECTED';
ALTER TYPE "InvoiceStatus" ADD VALUE 'CORRECTION_REQUIRED';

-- DropIndex
DROP INDEX "invoice_items_organization_id_task_assignment_id_key";

-- DropIndex
DROP INDEX "invoices_organization_id_client_profile_id_period_start_per_key";

-- AlterTable
ALTER TABLE "billing_settings" ADD COLUMN     "field_worker_can_create_bills" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "manager_can_create_bills" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "manager_can_send_invoices" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "manager_can_verify_bills" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "service_category_snapshot" VARCHAR(100),
ADD COLUMN     "charge_type" "InvoiceChargeType" NOT NULL DEFAULT 'SERVICE',
ALTER COLUMN "maintenance_service_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "approved_at" TIMESTAMPTZ(3),
ADD COLUMN     "approved_by_user_id" UUID,
ADD COLUMN     "complaint_id" UUID,
ADD COLUMN     "created_by_user_id" UUID,
ADD COLUMN     "source" "InvoiceSource" NOT NULL DEFAULT 'MONTHLY',
ADD COLUMN     "submitted_at" TIMESTAMPTZ(3),
ADD COLUMN     "task_assignment_id" UUID,
ADD COLUMN     "verified_at" TIMESTAMPTZ(3),
ADD COLUMN     "verified_by_user_id" UUID;

-- CreateTable
CREATE TABLE "invoice_verification_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "event" "InvoiceVerificationEvent" NOT NULL,
    "from_status" "InvoiceStatus",
    "to_status" "InvoiceStatus",
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_verification_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_attachments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "original_name" VARCHAR(255) NOT NULL,
    "content_type" VARCHAR(127) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "invoice_verification_history_organization_id_invoice_id_cre_idx" ON "invoice_verification_history"("organization_id", "invoice_id", "created_at");

-- CreateIndex
CREATE INDEX "invoice_verification_history_organization_id_actor_user_id__idx" ON "invoice_verification_history"("organization_id", "actor_user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_attachments_storage_key_key" ON "invoice_attachments"("storage_key");

-- CreateIndex
CREATE INDEX "invoice_attachments_organization_id_invoice_id_created_at_idx" ON "invoice_attachments"("organization_id", "invoice_id", "created_at");

-- CreateIndex
CREATE INDEX "invoice_items_organization_id_task_assignment_id_idx" ON "invoice_items"("organization_id", "task_assignment_id");

-- CreateIndex
CREATE INDEX "invoices_organization_id_source_period_start_period_end_idx" ON "invoices"("organization_id", "source", "period_start", "period_end");

-- CreateIndex
CREATE INDEX "invoices_organization_id_complaint_id_status_idx" ON "invoices"("organization_id", "complaint_id", "status");

-- CreateIndex
CREATE INDEX "invoices_organization_id_task_assignment_id_idx" ON "invoices"("organization_id", "task_assignment_id");

-- CreateIndex
CREATE INDEX "invoices_organization_id_created_by_user_id_created_at_idx" ON "invoices"("organization_id", "created_by_user_id", "created_at");

-- Retain one monthly invoice per client and period while allowing multiple
-- complaint bills for the same client and billing month.
CREATE UNIQUE INDEX "invoices_monthly_client_period_key"
  ON "invoices" ("organization_id", "client_profile_id", "period_start", "period_end")
  WHERE "source" = 'MONTHLY';

CREATE UNIQUE INDEX "invoices_complaint_single_bill_key"
  ON "invoices" ("organization_id", "complaint_id")
  WHERE "source" = 'COMPLAINT' AND "complaint_id" IS NOT NULL;

ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_source_complaint_task_check"
  CHECK (
    ("source" = 'MONTHLY' AND "complaint_id" IS NULL AND "task_assignment_id" IS NULL) OR
    ("source" = 'COMPLAINT' AND "complaint_id" IS NOT NULL AND "task_assignment_id" IS NOT NULL)
  );

ALTER TABLE "invoice_attachments"
  ADD CONSTRAINT "invoice_attachments_size_positive_check"
  CHECK ("size_bytes" > 0);

DO $$
DECLARE
  tenant_table TEXT;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'invoice_verification_history',
    'invoice_attachments'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (organization_id = nullif(current_setting(''app.current_organization_id'', true), '''')::uuid) WITH CHECK (organization_id = nullif(current_setting(''app.current_organization_id'', true), '''')::uuid)',
      tenant_table
    );
  END LOOP;
END
$$;

-- RenameForeignKey
ALTER TABLE "complaint_attachments" RENAME CONSTRAINT "complaint_attachments_organization_task_complaint_fkey" TO "complaint_attachments_organization_id_task_assignment_id_c_fkey";

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_created_by_user_id_fkey" FOREIGN KEY ("organization_id", "created_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_verified_by_user_id_fkey" FOREIGN KEY ("organization_id", "verified_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_approved_by_user_id_fkey" FOREIGN KEY ("organization_id", "approved_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_complaint_id_fkey" FOREIGN KEY ("organization_id", "complaint_id") REFERENCES "complaints"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_task_assignment_id_complaint_id_fkey" FOREIGN KEY ("organization_id", "task_assignment_id", "complaint_id") REFERENCES "task_assignments"("organization_id", "id", "complaint_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_verification_history" ADD CONSTRAINT "invoice_verification_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_verification_history" ADD CONSTRAINT "invoice_verification_history_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "invoices"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_verification_history" ADD CONSTRAINT "invoice_verification_history_organization_id_actor_user_id_fkey" FOREIGN KEY ("organization_id", "actor_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_attachments" ADD CONSTRAINT "invoice_attachments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_attachments" ADD CONSTRAINT "invoice_attachments_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "invoices"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_attachments" ADD CONSTRAINT "invoice_attachments_organization_id_uploaded_by_user_id_fkey" FOREIGN KEY ("organization_id", "uploaded_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "complaint_attachments_organization_task_hash_kind_key" RENAME TO "complaint_attachments_organization_id_task_assignment_id_co_key";

-- RenameIndex
ALTER INDEX "complaint_attachments_organization_task_kind_created_idx" RENAME TO "complaint_attachments_organization_id_task_assignment_id_ki_idx";
