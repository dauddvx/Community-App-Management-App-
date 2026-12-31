ALTER TABLE "invoices"
  DROP CONSTRAINT "invoices_source_complaint_task_check";

ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_source_complaint_task_check"
  CHECK (
    ("source" = 'MONTHLY' AND "complaint_id" IS NULL AND "task_assignment_id" IS NULL AND "violation_fine_id" IS NULL) OR
    ("source" = 'COMPLAINT' AND "complaint_id" IS NOT NULL AND "task_assignment_id" IS NOT NULL AND "violation_fine_id" IS NULL) OR
    ("source" = 'VIOLATION_FINE' AND "complaint_id" IS NULL AND "task_assignment_id" IS NULL AND "violation_fine_id" IS NOT NULL)
  );
