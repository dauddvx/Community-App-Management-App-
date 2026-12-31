ALTER TABLE "billing_settings"
  ADD COLUMN "contact_email" VARCHAR(320),
  ADD COLUMN "contact_phone" VARCHAR(32),
  ADD COLUMN "organization_address" VARCHAR(500);

ALTER TABLE "invoices"
  ADD COLUMN "organization_name_snapshot" VARCHAR(160),
  ADD COLUMN "organization_contact_email" VARCHAR(320),
  ADD COLUMN "organization_contact_phone" VARCHAR(32),
  ADD COLUMN "organization_address_snapshot" VARCHAR(500);

UPDATE "invoices" AS invoice
SET "organization_name_snapshot" = organization."name"
FROM "organizations" AS organization
WHERE organization."id" = invoice."organization_id";

ALTER TABLE "invoices"
  ALTER COLUMN "organization_name_snapshot" SET NOT NULL;
