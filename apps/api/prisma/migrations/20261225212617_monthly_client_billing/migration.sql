-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PAID', 'PARTIALLY_PAID', 'OVERDUE', 'VOID');

-- CreateEnum
CREATE TYPE "InvoiceEmailStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "InvoiceAdjustmentType" AS ENUM ('CHARGE', 'CREDIT');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'INVOICE_ISSUED';

-- AlterTable
ALTER TABLE "complaints" ADD COLUMN     "billable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "billable_quantity" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "maintenance_service_id" UUID;

-- AlterTable
ALTER TABLE "violations" ALTER COLUMN "category" DROP DEFAULT;

-- CreateTable
CREATE TABLE "service_categories" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_services" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "maintenance_services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_pricing" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'PKR',
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_pricing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_settings" (
    "organization_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'PKR',
    "tax_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "due_days" INTEGER NOT NULL DEFAULT 14,
    "billing_day" INTEGER NOT NULL DEFAULT 1,
    "time_zone" VARCHAR(80) NOT NULL DEFAULT 'Asia/Karachi',
    "auto_issue" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "client_profile_id" UUID NOT NULL,
    "invoice_number" VARCHAR(40) NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" CHAR(3) NOT NULL DEFAULT 'PKR',
    "subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tax_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "additional_charges" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "generated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "issued_at" TIMESTAMPTZ(3),
    "issued_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "task_assignment_id" UUID NOT NULL,
    "complaint_id" UUID NOT NULL,
    "maintenance_service_id" UUID NOT NULL,
    "description_snapshot" VARCHAR(500) NOT NULL,
    "property_snapshot" VARCHAR(320) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "line_total" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_adjustments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "type" "InvoiceAdjustmentType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_records" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "recorded_by_user_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reference" VARCHAR(120),
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_email_logs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "status" "InvoiceEmailStatus" NOT NULL DEFAULT 'PENDING',
    "recipient" VARCHAR(320) NOT NULL,
    "error" VARCHAR(500),
    "attempted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "invoice_email_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_job_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'RUNNING',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "last_error" VARCHAR(500),
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "billing_job_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "service_categories_organization_id_is_active_name_idx" ON "service_categories"("organization_id", "is_active", "name");

-- CreateIndex
CREATE UNIQUE INDEX "service_categories_organization_id_id_key" ON "service_categories"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "service_categories_organization_id_name_key" ON "service_categories"("organization_id", "name");

-- CreateIndex
CREATE INDEX "maintenance_services_organization_id_is_active_name_idx" ON "maintenance_services"("organization_id", "is_active", "name");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_services_organization_id_id_key" ON "maintenance_services"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_services_organization_id_category_id_name_key" ON "maintenance_services"("organization_id", "category_id", "name");

-- CreateIndex
CREATE INDEX "service_pricing_organization_id_updated_at_idx" ON "service_pricing"("organization_id", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "service_pricing_organization_id_service_id_key" ON "service_pricing"("organization_id", "service_id");

-- CreateIndex
CREATE INDEX "invoices_organization_id_status_due_at_idx" ON "invoices"("organization_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "invoices_organization_id_period_start_period_end_idx" ON "invoices"("organization_id", "period_start", "period_end");

-- CreateIndex
CREATE INDEX "invoices_organization_id_client_profile_id_generated_at_idx" ON "invoices"("organization_id", "client_profile_id", "generated_at");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_organization_id_id_key" ON "invoices"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_organization_id_invoice_number_key" ON "invoices"("organization_id", "invoice_number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_organization_id_client_profile_id_period_start_per_key" ON "invoices"("organization_id", "client_profile_id", "period_start", "period_end");

-- CreateIndex
CREATE INDEX "invoice_items_organization_id_invoice_id_idx" ON "invoice_items"("organization_id", "invoice_id");

-- CreateIndex
CREATE INDEX "invoice_items_organization_id_complaint_id_idx" ON "invoice_items"("organization_id", "complaint_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_items_organization_id_task_assignment_id_key" ON "invoice_items"("organization_id", "task_assignment_id");

-- CreateIndex
CREATE INDEX "invoice_adjustments_organization_id_invoice_id_created_at_idx" ON "invoice_adjustments"("organization_id", "invoice_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_records_organization_id_invoice_id_received_at_idx" ON "payment_records"("organization_id", "invoice_id", "received_at");

-- CreateIndex
CREATE INDEX "invoice_email_logs_organization_id_invoice_id_status_idx" ON "invoice_email_logs"("organization_id", "invoice_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_email_logs_organization_id_invoice_id_attempt_key" ON "invoice_email_logs"("organization_id", "invoice_id", "attempt");

-- CreateIndex
CREATE INDEX "billing_job_runs_organization_id_status_started_at_idx" ON "billing_job_runs"("organization_id", "status", "started_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_job_runs_organization_id_period_start_period_end_key" ON "billing_job_runs"("organization_id", "period_start", "period_end");

-- CreateIndex
CREATE INDEX "complaints_organization_id_billable_status_resolved_at_idx" ON "complaints"("organization_id", "billable", "status", "resolved_at");

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_organization_id_maintenance_service_id_fkey" FOREIGN KEY ("organization_id", "maintenance_service_id") REFERENCES "maintenance_services"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_categories" ADD CONSTRAINT "service_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_services" ADD CONSTRAINT "maintenance_services_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_services" ADD CONSTRAINT "maintenance_services_organization_id_category_id_fkey" FOREIGN KEY ("organization_id", "category_id") REFERENCES "service_categories"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_pricing" ADD CONSTRAINT "service_pricing_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_pricing" ADD CONSTRAINT "service_pricing_organization_id_service_id_fkey" FOREIGN KEY ("organization_id", "service_id") REFERENCES "maintenance_services"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_pricing" ADD CONSTRAINT "service_pricing_organization_id_updated_by_id_fkey" FOREIGN KEY ("organization_id", "updated_by_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_client_profile_id_fkey" FOREIGN KEY ("organization_id", "client_profile_id") REFERENCES "client_profiles"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_issued_by_user_id_fkey" FOREIGN KEY ("organization_id", "issued_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "invoices"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_organization_id_task_assignment_id_fkey" FOREIGN KEY ("organization_id", "task_assignment_id") REFERENCES "task_assignments"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_organization_id_complaint_id_fkey" FOREIGN KEY ("organization_id", "complaint_id") REFERENCES "complaints"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_organization_id_maintenance_service_id_fkey" FOREIGN KEY ("organization_id", "maintenance_service_id") REFERENCES "maintenance_services"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_adjustments" ADD CONSTRAINT "invoice_adjustments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_adjustments" ADD CONSTRAINT "invoice_adjustments_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "invoices"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_adjustments" ADD CONSTRAINT "invoice_adjustments_organization_id_actor_user_id_fkey" FOREIGN KEY ("organization_id", "actor_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "invoices"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_organization_id_recorded_by_user_id_fkey" FOREIGN KEY ("organization_id", "recorded_by_user_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_email_logs" ADD CONSTRAINT "invoice_email_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_email_logs" ADD CONSTRAINT "invoice_email_logs_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "invoices"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_job_runs" ADD CONSTRAINT "billing_job_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "violation_histories_organization_id_violation_id_visible_to_cli" RENAME TO "violation_histories_organization_id_violation_id_visible_to_idx";
