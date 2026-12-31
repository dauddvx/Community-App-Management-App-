CREATE TYPE "ViolationAppealStatus" AS ENUM (
  'SUBMITTED',
  'UNDER_REVIEW',
  'ACCEPTED',
  'REJECTED',
  'WITHDRAWN'
);

CREATE TABLE "violation_appeals" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "violation_id" UUID NOT NULL,
  "submitted_by_user_id" UUID NOT NULL,
  "reviewed_by_user_id" UUID,
  "reason" TEXT NOT NULL,
  "status" "ViolationAppealStatus" NOT NULL DEFAULT 'SUBMITTED',
  "review_note" VARCHAR(4000),
  "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_at" TIMESTAMPTZ(3),
  "withdrawn_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "violation_appeals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "violation_appeals_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "violation_appeals_organization_id_violation_id_fkey"
    FOREIGN KEY ("organization_id", "violation_id")
    REFERENCES "violations"("organization_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "violation_appeals_organization_id_submitted_by_user_id_fkey"
    FOREIGN KEY ("organization_id", "submitted_by_user_id")
    REFERENCES "users"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "violation_appeals_organization_id_reviewed_by_user_id_fkey"
    FOREIGN KEY ("organization_id", "reviewed_by_user_id")
    REFERENCES "users"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "violation_appeals_organization_id_id_key"
  ON "violation_appeals"("organization_id", "id");
CREATE INDEX "violation_appeals_organization_id_violation_id_submitted_at_idx"
  ON "violation_appeals"("organization_id", "violation_id", "submitted_at");
CREATE INDEX "violation_appeals_organization_id_status_submitted_at_idx"
  ON "violation_appeals"("organization_id", "status", "submitted_at");

ALTER TABLE "violation_appeals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "violation_appeals" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "violation_appeals"
  USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);
