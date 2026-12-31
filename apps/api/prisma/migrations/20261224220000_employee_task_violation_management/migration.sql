CREATE TYPE "TaskHistoryEventType" AS ENUM (
  'STATUS_CHANGED',
  'ASSIGNED',
  'REASSIGNED',
  'ACKNOWLEDGED',
  'WORK_NOTE',
  'WORK_STARTED',
  'RESOLVED'
);

CREATE TYPE "ViolationCategory" AS ENUM (
  'UNAUTHORIZED_PARKING',
  'IMPROPER_WASTE_DISPOSAL',
  'NOISE_COMPLAINT',
  'UNAUTHORIZED_CONSTRUCTION',
  'BLOCKING_COMMON_AREAS',
  'PREMISES_POLICY'
);

CREATE TYPE "ViolationHistoryEventType" AS ENUM (
  'REPORTED',
  'REVIEWED',
  'WARNING_ISSUED',
  'ACTION_REQUIRED',
  'RESOLVED',
  'CLOSED',
  'ADMIN_REMARK',
  'CLIENT_RESPONSE'
);

ALTER TABLE "employee_profiles"
  ADD COLUMN "department" VARCHAR(100);

ALTER TABLE "task_assignments"
  ADD COLUMN "priority" "ComplaintPriority" NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN "instructions" VARCHAR(2000),
  ADD COLUMN "due_at" TIMESTAMPTZ(3);

UPDATE "task_assignments" AS assignment
SET "priority" = complaint."priority"
FROM "complaints" AS complaint
WHERE complaint."organization_id" = assignment."organization_id"
  AND complaint."id" = assignment."complaint_id";

ALTER TABLE "task_histories"
  ADD COLUMN "assignment_id" UUID,
  ADD COLUMN "event_type" "TaskHistoryEventType" NOT NULL DEFAULT 'STATUS_CHANGED',
  ADD CONSTRAINT "task_histories_organization_id_assignment_id_fkey"
    FOREIGN KEY ("organization_id", "assignment_id")
    REFERENCES "task_assignments"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "task_histories_organization_id_assignment_id_created_at_idx"
  ON "task_histories"("organization_id", "assignment_id", "created_at");

ALTER TABLE "violations"
  ADD COLUMN "category" "ViolationCategory" NOT NULL DEFAULT 'PREMISES_POLICY',
  ADD COLUMN "allow_client_response" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "violation_histories" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "violation_id" UUID NOT NULL,
  "actor_user_id" UUID NOT NULL,
  "event_type" "ViolationHistoryEventType" NOT NULL,
  "from_status" "ViolationStatus",
  "to_status" "ViolationStatus",
  "note" VARCHAR(4000),
  "visible_to_client" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "violation_histories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "violation_histories_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "violation_histories_organization_id_violation_id_fkey"
    FOREIGN KEY ("organization_id", "violation_id")
    REFERENCES "violations"("organization_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "violation_histories_organization_id_actor_user_id_fkey"
    FOREIGN KEY ("organization_id", "actor_user_id")
    REFERENCES "users"("organization_id", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "violation_histories_organization_id_violation_id_created_at_idx"
  ON "violation_histories"("organization_id", "violation_id", "created_at");
CREATE INDEX "violation_histories_organization_id_violation_id_visible_to_client_created_at_idx"
  ON "violation_histories"("organization_id", "violation_id", "visible_to_client", "created_at");

ALTER TABLE "violation_histories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "violation_histories" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "violation_histories"
  USING ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = nullif(current_setting('app.current_organization_id', true), '')::uuid);
