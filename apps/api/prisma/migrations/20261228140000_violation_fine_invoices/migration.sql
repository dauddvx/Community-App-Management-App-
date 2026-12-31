ALTER TYPE "InvoiceSource" ADD VALUE IF NOT EXISTS 'VIOLATION_FINE';

ALTER TABLE "invoices"
  ADD COLUMN "violation_fine_id" UUID;

ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_organization_id_violation_fine_id_fkey"
  FOREIGN KEY ("organization_id", "violation_fine_id")
  REFERENCES "violation_fines"("organization_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "invoices_organization_id_violation_fine_id_key"
  ON "invoices"("organization_id", "violation_fine_id");
