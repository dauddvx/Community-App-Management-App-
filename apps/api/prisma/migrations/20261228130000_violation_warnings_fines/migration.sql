CREATE TYPE "ViolationWarningStatus" AS ENUM ('ACTIVE', 'ACKNOWLEDGED', 'EXPIRED', 'VOID');
CREATE TYPE "ViolationFineStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'VOID');

CREATE TABLE "violation_warnings" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "violation_id" UUID NOT NULL,
  "issued_by_user_id" UUID NOT NULL,
  "title" VARCHAR(180) NOT NULL,
  "notice_text" TEXT NOT NULL,
  "due_at" TIMESTAMPTZ(3),
  "status" "ViolationWarningStatus" NOT NULL DEFAULT 'ACTIVE',
  "acknowledged_at" TIMESTAMPTZ(3),
  "voided_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "violation_warnings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "violation_warnings_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "violation_warnings_organization_id_violation_id_fkey"
    FOREIGN KEY ("organization_id", "violation_id") REFERENCES "violations"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "violation_warnings_organization_id_issued_by_user_id_fkey"
    FOREIGN KEY ("organization_id", "issued_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "violation_warnings_organization_id_id_key"
  ON "violation_warnings"("organization_id", "id");
CREATE INDEX "violation_warnings_organization_id_violation_id_created_at_idx"
  ON "violation_warnings"("organization_id", "violation_id", "created_at");
CREATE INDEX "violation_warnings_organization_id_status_created_at_idx"
  ON "violation_warnings"("organization_id", "status", "created_at");

ALTER TABLE "violation_warnings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "violation_warnings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "violation_warnings"
  USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);

CREATE TABLE "violation_fines" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "violation_id" UUID NOT NULL,
  "proposed_by_user_id" UUID NOT NULL,
  "approved_by_user_id" UUID,
  "amount" DECIMAL(14,2) NOT NULL,
  "currency" VARCHAR(12) NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "ViolationFineStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "due_at" TIMESTAMPTZ(3),
  "approved_at" TIMESTAMPTZ(3),
  "rejected_at" TIMESTAMPTZ(3),
  "rejection_reason" VARCHAR(2000),
  "voided_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "violation_fines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "violation_fines_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "violation_fines_organization_id_violation_id_fkey"
    FOREIGN KEY ("organization_id", "violation_id") REFERENCES "violations"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "violation_fines_organization_id_proposed_by_user_id_fkey"
    FOREIGN KEY ("organization_id", "proposed_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "violation_fines_organization_id_approved_by_user_id_fkey"
    FOREIGN KEY ("organization_id", "approved_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);

ALTER TABLE "violation_fines"
  ADD CONSTRAINT "violation_fines_amount_positive" CHECK ("amount" >= 0);

CREATE UNIQUE INDEX "violation_fines_organization_id_id_key"
  ON "violation_fines"("organization_id", "id");
CREATE UNIQUE INDEX "violation_fines_organization_id_violation_id_key"
  ON "violation_fines"("organization_id", "violation_id");
CREATE INDEX "violation_fines_organization_id_status_created_at_idx"
  ON "violation_fines"("organization_id", "status", "created_at");

ALTER TABLE "violation_fines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "violation_fines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "violation_fines"
  USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);
