-- Tarifs du catalogue saisis dans une autre devise que la devise de base (ex. USD avec comptabilité en CDF)
ALTER TABLE "lab_settings" ADD COLUMN "price_currency" VARCHAR(3);

ALTER TABLE "invoices" ADD COLUMN "price_currency" VARCHAR(3);
ALTER TABLE "invoices" ADD COLUMN "price_rate" DECIMAL(14,4);

ALTER TABLE "invoice_lines" ADD COLUMN "price_amount" DECIMAL(12,2);

-- Monnaie rendue dans la devise remise : devise de la monnaie enregistrée sur chaque paiement.
-- Paiements existants : la monnaie était rendue en devise de base de la session de caisse.
ALTER TABLE "payments" ADD COLUMN "change_currency" VARCHAR(3);
UPDATE "payments" p SET "change_currency" = cs."base_currency" FROM "cash_sessions" cs WHERE cs."id" = p."cash_session_id";
ALTER TABLE "payments" ALTER COLUMN "change_currency" SET NOT NULL;
