CREATE TYPE "PaymentMethod" AS ENUM (
  'CASH',
  'BANK_TRANSFER',
  'CARD',
  'CHECK',
  'ONLINE',
  'OTHER'
);

ALTER TABLE "payment_records"
  ADD COLUMN "payment_method" "PaymentMethod" NOT NULL DEFAULT 'OTHER',
  ADD COLUMN "receipt_number" VARCHAR(40);

CREATE UNIQUE INDEX "payment_records_organization_id_receipt_number_key"
  ON "payment_records"("organization_id", "receipt_number");
