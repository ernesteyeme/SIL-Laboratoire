-- =====================================================================
-- Collaboration médecin : rétrocessions aux prescripteurs
--   * taux par défaut (lab_settings) et taux propre à un prescripteur ;
--   * taux figé sur chaque paiement (un changement de taux ne réécrit pas le passé) ;
--   * versements (décaissements) tracés, jamais supprimés ;
--   * vue des encaissements éligibles (une ligne par paiement, sans double comptage).
-- =====================================================================

-- Taux paramétrables
ALTER TABLE "lab_settings" ADD COLUMN "prescriber_commission_percent" DECIMAL(5,2) NOT NULL DEFAULT 10;
ALTER TABLE "lab_settings" ADD CONSTRAINT "lab_settings_commission_percent_range"
    CHECK ("prescriber_commission_percent" >= 0 AND "prescriber_commission_percent" <= 100);

ALTER TABLE "prescribers" ADD COLUMN "commission_percent" DECIMAL(5,2);
ALTER TABLE "prescribers" ADD CONSTRAINT "prescribers_commission_percent_range"
    CHECK ("commission_percent" IS NULL OR ("commission_percent" >= 0 AND "commission_percent" <= 100));

-- Taux figé au paiement
ALTER TABLE "payments" ADD COLUMN "commission_percent" DECIMAL(5,2);
ALTER TABLE "payments" ADD CONSTRAINT "payments_commission_percent_range"
    CHECK ("commission_percent" IS NULL OR ("commission_percent" >= 0 AND "commission_percent" <= 100));

-- Reprise de l'existant : paiements des demandes ayant un prescripteur → taux en vigueur aujourd'hui
UPDATE "payments" p
SET "commission_percent" = COALESCE(pr."commission_percent", ls."prescriber_commission_percent", 10)
FROM "invoices" i
JOIN "lab_orders" o ON o."id" = i."order_id"
JOIN "prescribers" pr ON pr."id" = o."prescriber_id"
LEFT JOIN "lab_settings" ls ON ls."id" = 1
WHERE i."id" = p."invoice_id";

-- CreateEnum
CREATE TYPE "PrescriberPayoutStatus" AS ENUM ('RECORDED', 'CANCELLED');

-- CreateTable
CREATE TABLE "prescriber_payouts" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "request_key" UUID NOT NULL,
    "prescriber_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "tendered_amount" DECIMAL(12,2) NOT NULL,
    "exchange_rate" DECIMAL(14,4),
    "method" "PaymentMethod" NOT NULL,
    "reference" VARCHAR(100),
    "note" VARCHAR(500),
    "cash_session_id" UUID,
    "paid_by_id" UUID NOT NULL,
    "paid_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "PrescriberPayoutStatus" NOT NULL DEFAULT 'RECORDED',
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancellation_reason" VARCHAR(500),

    CONSTRAINT "prescriber_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "prescriber_payouts_number_key" ON "prescriber_payouts"("number");
CREATE UNIQUE INDEX "prescriber_payouts_request_key_key" ON "prescriber_payouts"("request_key");
CREATE INDEX "prescriber_payouts_prescriber_id_period_start_period_end_idx" ON "prescriber_payouts"("prescriber_id", "period_start", "period_end");
CREATE INDEX "prescriber_payouts_cash_session_id_idx" ON "prescriber_payouts"("cash_session_id");
CREATE INDEX "prescriber_payouts_paid_at_idx" ON "prescriber_payouts"("paid_at");

-- AddForeignKey
ALTER TABLE "prescriber_payouts" ADD CONSTRAINT "prescriber_payouts_prescriber_id_fkey"
    FOREIGN KEY ("prescriber_id") REFERENCES "prescribers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prescriber_payouts" ADD CONSTRAINT "prescriber_payouts_cash_session_id_fkey"
    FOREIGN KEY ("cash_session_id") REFERENCES "cash_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Contraintes métier
ALTER TABLE "prescriber_payouts" ADD CONSTRAINT "prescriber_payouts_amounts_positive" CHECK (
    "amount" > 0 AND "tendered_amount" > 0 AND ("exchange_rate" IS NULL OR "exchange_rate" > 0)
);
ALTER TABLE "prescriber_payouts" ADD CONSTRAINT "prescriber_payouts_period_valid" CHECK ("period_start" <= "period_end");
ALTER TABLE "prescriber_payouts" ADD CONSTRAINT "prescriber_payouts_cash_needs_session" CHECK (
    "method" <> 'CASH' OR "cash_session_id" IS NOT NULL
);
ALTER TABLE "prescriber_payouts" ADD CONSTRAINT "prescriber_payouts_cancellation_complete" CHECK (
    ("status" = 'RECORDED' AND "cancelled_at" IS NULL AND "cancelled_by_id" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL AND "cancelled_by_id" IS NOT NULL AND "cancellation_reason" IS NOT NULL)
);

-- Traçabilité : un versement n'est jamais supprimé ni modifié ; seule l'annulation (une fois) est permise.
CREATE OR REPLACE FUNCTION prescriber_payouts_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'prescriber_payouts : suppression interdite (annuler le versement)';
    END IF;
    IF OLD."status" = 'CANCELLED' THEN
        RAISE EXCEPTION 'prescriber_payouts : versement déjà annulé';
    END IF;
    IF (NEW."number", NEW."request_key", NEW."prescriber_id", NEW."period_start", NEW."period_end", NEW."amount",
        NEW."currency", NEW."tendered_amount", NEW."exchange_rate", NEW."method", NEW."reference", NEW."note",
        NEW."cash_session_id", NEW."paid_by_id", NEW."paid_at")
       IS DISTINCT FROM
       (OLD."number", OLD."request_key", OLD."prescriber_id", OLD."period_start", OLD."period_end", OLD."amount",
        OLD."currency", OLD."tendered_amount", OLD."exchange_rate", OLD."method", OLD."reference", OLD."note",
        OLD."cash_session_id", OLD."paid_by_id", OLD."paid_at") THEN
        RAISE EXCEPTION 'prescriber_payouts : seule l''annulation est autorisée';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER prescriber_payouts_immutable BEFORE UPDATE OR DELETE ON "prescriber_payouts"
    FOR EACH ROW EXECUTE FUNCTION prescriber_payouts_guard();

-- ---------------------------------------------------------------------
-- Vue : encaissements éligibles à la rétrocession, une ligne par paiement.
-- Une facture appartient à une seule demande, qui a un seul prescripteur :
-- chaque paiement (partiel ou complet, multi-examens) est attribué une seule fois.
-- Exclus : paiements annulés, factures annulées, demandes annulées.
-- La part tiers payant (assurance) n'est pas encaissée : elle n'entre pas dans `amount`.
-- ---------------------------------------------------------------------
CREATE VIEW "v_prescriber_commission_payments" AS
SELECT
    p."id"                  AS "payment_id",
    p."number"              AS "payment_number",
    p."received_at",
    p."amount",
    r."percent"             AS "commission_percent",
    ROUND(p."amount" * r."percent" / 100, 2) AS "commission_amount",
    i."id"                  AS "invoice_id",
    i."number"              AS "invoice_number",
    o."id"                  AS "order_id",
    o."number"              AS "order_number",
    o."patient_id",
    o."prescriber_id"
FROM "payments" p
JOIN "invoices" i ON i."id" = p."invoice_id"
JOIN "lab_orders" o ON o."id" = i."order_id"
LEFT JOIN "prescribers" pr ON pr."id" = o."prescriber_id"
LEFT JOIN "lab_settings" ls ON ls."id" = 1
-- Taux figé au paiement ; à défaut (prescripteur ajouté après coup), taux actuel du prescripteur puis du laboratoire.
CROSS JOIN LATERAL (
    SELECT CASE WHEN o."prescriber_id" IS NULL THEN 0
                ELSE COALESCE(p."commission_percent", pr."commission_percent", ls."prescriber_commission_percent", 10)
           END AS "percent"
) r
WHERE p."cancelled_at" IS NULL
  AND i."status" <> 'CANCELLED'
  AND o."status" <> 'CANCELLED';
