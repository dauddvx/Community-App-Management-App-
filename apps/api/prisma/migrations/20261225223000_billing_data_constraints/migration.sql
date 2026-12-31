ALTER TABLE "complaints"
  ADD CONSTRAINT "complaints_billable_quantity_positive_check"
  CHECK ("billable_quantity" > 0);

ALTER TABLE "service_pricing"
  ADD CONSTRAINT "service_pricing_unit_price_positive_check"
  CHECK ("unit_price" > 0);

ALTER TABLE "billing_settings"
  ADD CONSTRAINT "billing_settings_tax_percent_range_check"
  CHECK ("tax_percent" BETWEEN 0 AND 100),
  ADD CONSTRAINT "billing_settings_discount_percent_range_check"
  CHECK ("discount_percent" BETWEEN 0 AND 100),
  ADD CONSTRAINT "billing_settings_due_days_range_check"
  CHECK ("due_days" BETWEEN 1 AND 365),
  ADD CONSTRAINT "billing_settings_billing_day_range_check"
  CHECK ("billing_day" BETWEEN 1 AND 31);

ALTER TABLE "invoices"
  ADD CONSTRAINT "invoices_period_order_check"
  CHECK ("period_start" <= "period_end"),
  ADD CONSTRAINT "invoices_amounts_nonnegative_check"
  CHECK (
    "subtotal" >= 0 AND
    "tax_percent" BETWEEN 0 AND 100 AND
    "tax_amount" >= 0 AND
    "additional_charges" >= 0 AND
    "discount" >= 0 AND
    "total" >= 0
  );

ALTER TABLE "invoice_items"
  ADD CONSTRAINT "invoice_items_quantity_positive_check"
  CHECK ("quantity" > 0),
  ADD CONSTRAINT "invoice_items_amounts_nonnegative_check"
  CHECK ("unit_price" >= 0 AND "line_total" >= 0),
  ADD CONSTRAINT "invoice_items_line_total_check"
  CHECK ("line_total" = "unit_price" * "quantity");

ALTER TABLE "invoice_adjustments"
  ADD CONSTRAINT "invoice_adjustments_amount_positive_check"
  CHECK ("amount" > 0);

ALTER TABLE "payment_records"
  ADD CONSTRAINT "payment_records_amount_positive_check"
  CHECK ("amount" > 0);

ALTER TABLE "invoice_email_logs"
  ADD CONSTRAINT "invoice_email_logs_attempt_positive_check"
  CHECK ("attempt" > 0);

ALTER TABLE "billing_job_runs"
  ADD CONSTRAINT "billing_job_runs_attempts_positive_check"
  CHECK ("attempts" > 0),
  ADD CONSTRAINT "billing_job_runs_status_check"
  CHECK ("status" IN ('RUNNING', 'COMPLETED', 'FAILED'));
