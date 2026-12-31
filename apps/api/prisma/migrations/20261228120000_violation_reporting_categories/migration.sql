CREATE TABLE "violation_categories" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "code" VARCHAR(80) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" VARCHAR(500),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "violation_categories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "violation_categories_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "violation_categories_organization_id_id_key"
  ON "violation_categories"("organization_id", "id");
CREATE UNIQUE INDEX "violation_categories_organization_id_code_key"
  ON "violation_categories"("organization_id", "code");
CREATE UNIQUE INDEX "violation_categories_organization_id_name_key"
  ON "violation_categories"("organization_id", "name");
CREATE INDEX "violation_categories_organization_id_is_active_name_idx"
  ON "violation_categories"("organization_id", "is_active", "name");

ALTER TABLE "violation_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "violation_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "violation_categories"
  USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);

INSERT INTO "violation_categories" (
  "id", "organization_id", "code", "name", "created_at", "updated_at"
)
SELECT
  gen_random_uuid(),
  organization."id",
  category_seed."code",
  category_seed."name",
  now(),
  now()
FROM "organizations" AS organization
CROSS JOIN (
  VALUES
    ('UNAUTHORIZED_PARKING', 'Unauthorized Parking'),
    ('IMPROPER_WASTE_DISPOSAL', 'Improper Waste Disposal'),
    ('NOISE_COMPLAINT', 'Noise Violation'),
    ('UNAUTHORIZED_CONSTRUCTION', 'Unauthorized Construction'),
    ('BLOCKING_COMMON_AREAS', 'Blocking Common Areas'),
    ('PREMISES_POLICY', 'Premises Policy'),
    ('PROPERTY_DAMAGE', 'Property Damage'),
    ('SECURITY_CONCERN', 'Security Concern'),
    ('COMMON_AREA_MISUSE', 'Common Area Misuse')
) AS category_seed("code", "name")
ON CONFLICT ("organization_id", "code") DO NOTHING;

ALTER TABLE "violations"
  ADD COLUMN "category_id" UUID,
  ADD COLUMN "category_snapshot" VARCHAR(120),
  ADD COLUMN "location_description" VARCHAR(250),
  ADD COLUMN "occurred_at" TIMESTAMPTZ(3),
  ADD COLUMN "reporter_remarks" VARCHAR(2000);

UPDATE "violations" AS violation
SET
  "category_id" = category.id,
  "category_snapshot" = category.name,
  "location_description" = 'Not specified',
  "occurred_at" = violation."created_at"
FROM "violation_categories" AS category
WHERE category."organization_id" = violation."organization_id"
  AND category."code" = violation."category"::text;

ALTER TABLE "violations"
  ALTER COLUMN "category_id" SET NOT NULL,
  ALTER COLUMN "category_snapshot" SET NOT NULL,
  ALTER COLUMN "location_description" SET NOT NULL,
  ALTER COLUMN "occurred_at" SET NOT NULL,
  ADD CONSTRAINT "violations_organization_id_category_id_fkey"
    FOREIGN KEY ("organization_id", "category_id")
    REFERENCES "violation_categories"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "violations_organization_id_category_id_created_at_idx"
  ON "violations"("organization_id", "category_id", "created_at");
