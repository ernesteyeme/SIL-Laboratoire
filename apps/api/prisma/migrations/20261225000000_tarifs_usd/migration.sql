-- Tarifs du catalogue saisis dans une autre devise que la devise de base (ex. USD avec comptabilité en CDF)
ALTER TABLE "lab_settings" ADD COLUMN "price_currency" VARCHAR(3);

ALTER TABLE "invoices" ADD COLUMN "price_currency" VARCHAR(3);
ALTER TABLE "invoices" ADD COLUMN "price_rate" DECIMAL(14,4);

ALTER TABLE "invoice_lines" ADD COLUMN "price_amount" DECIMAL(12,2);
