-- =====================================================================
-- Paie : prime seule (sans indice, valeur du point, salaire de base ni autre gain), montants en CDF et en USD
--   Prime = enveloppe du mois × pourcentage de l'agent
--   Net   = prime − absences − sanction − avances et prêts, dans chaque devise
--
-- Une paie peut avoir deux enveloppes : « currency » est la devise principale, « secondary_* » l'autre devise.
--
-- Les paies clôturées avec la version 1.37.0 ne changent pas : leurs colonnes (indice, point, salaire de base,
-- autre gain, grade) sont conservées et restent affichées. Les nouvelles paies les laissent vides ou à zéro.
-- =====================================================================

ALTER TABLE "grille_paie" ALTER COLUMN "pay_index" DROP NOT NULL;
ALTER TABLE "periodes_paie" ALTER COLUMN "point_value" DROP NOT NULL;
ALTER TABLE "bulletins_paie" ALTER COLUMN "pay_index" DROP NOT NULL;
ALTER TABLE "bulletins_paie" ALTER COLUMN "point_value" DROP NOT NULL;
ALTER TABLE "bulletins_paie" ALTER COLUMN "base_salary" SET DEFAULT 0;

-- Taux du mois (CDF pour 1 USD), figé avec la paie. Facultatif si tout est dans la même devise.
ALTER TABLE "periodes_paie" ADD COLUMN "cdf_per_usd" DECIMAL(14,4);
ALTER TABLE "periodes_paie" ADD CONSTRAINT "periodes_paie_rate" CHECK ("cdf_per_usd" IS NULL OR "cdf_per_usd" > 0);

-- Seconde enveloppe et montants dans la seconde devise
ALTER TABLE "periodes_paie" ADD COLUMN "secondary_currency" VARCHAR(3);
ALTER TABLE "periodes_paie" ADD COLUMN "secondary_envelope" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "periodes_paie" ADD CONSTRAINT "periodes_paie_secondary" CHECK (
    "secondary_envelope" >= 0 AND ("secondary_currency" IS NULL OR "secondary_currency" <> "currency")
    AND ("secondary_envelope" = 0 OR "secondary_currency" IS NOT NULL)
);
ALTER TABLE "bulletins_paie"
    ADD COLUMN "secondary_bonus" DECIMAL(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN "secondary_absence_deduction" DECIMAL(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN "secondary_sanction" DECIMAL(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN "secondary_advance_repayment" DECIMAL(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN "secondary_net" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "bulletins_paie" ADD CONSTRAINT "bulletins_paie_secondary" CHECK (
    "secondary_bonus" >= 0 AND "secondary_absence_deduction" >= 0 AND "secondary_sanction" >= 0 AND "secondary_advance_repayment" >= 0
    AND "secondary_net" = "secondary_bonus" - "secondary_absence_deduction" - "secondary_sanction" - "secondary_advance_repayment"
    AND ("number" IS NULL OR "secondary_net" >= 0)
    AND ("secondary_sanction" = 0 OR "sanction_label" IS NOT NULL)
);

-- Devise de chaque avance : jusqu'ici, celle du laboratoire.
ALTER TABLE "avances_paie" ADD COLUMN "currency" VARCHAR(3);
ALTER TABLE "avances_paie" DISABLE TRIGGER "avances_paie_guard";
UPDATE "avances_paie" SET "currency" = COALESCE((SELECT "currency" FROM "lab_settings" WHERE "id" = 1), 'CDF');
ALTER TABLE "avances_paie" ENABLE TRIGGER "avances_paie_guard";
ALTER TABLE "avances_paie" ALTER COLUMN "currency" SET NOT NULL;

-- Retenue dans la devise de l'avance (« amount » est dans « currency », la devise où elle est prélevée).
ALTER TABLE "remboursements_paie" ADD COLUMN "advance_amount" DECIMAL(14,2);
ALTER TABLE "remboursements_paie" ADD COLUMN "currency" VARCHAR(3);
ALTER TABLE "remboursements_paie" DISABLE TRIGGER "remboursements_paie_locked";
UPDATE "remboursements_paie" r SET "advance_amount" = r."amount", "currency" = p."currency"
  FROM "bulletins_paie" b JOIN "periodes_paie" p ON p."id" = b."period_id" WHERE b."id" = r."slip_id";
ALTER TABLE "remboursements_paie" ENABLE TRIGGER "remboursements_paie_locked";
ALTER TABLE "remboursements_paie" ALTER COLUMN "advance_amount" SET NOT NULL;
ALTER TABLE "remboursements_paie" ALTER COLUMN "currency" SET NOT NULL;
ALTER TABLE "remboursements_paie" ADD CONSTRAINT "remboursements_paie_advance_amount" CHECK ("advance_amount" >= 0);

-- La devise d'une avance ne change pas non plus.
CREATE OR REPLACE FUNCTION paie_advance_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'avances_paie : suppression interdite (annuler l''avance)';
    END IF;
    IF OLD."status" = 'CANCELLED' THEN
        RAISE EXCEPTION 'avances_paie : avance % déjà annulée', OLD."number";
    END IF;
    IF (NEW."number", NEW."request_key", NEW."agent_id", NEW."kind", NEW."currency", NEW."amount", NEW."installment", NEW."first_period", NEW."reason", NEW."created_by_id", NEW."created_at")
       IS DISTINCT FROM
       (OLD."number", OLD."request_key", OLD."agent_id", OLD."kind", OLD."currency", OLD."amount", OLD."installment", OLD."first_period", OLD."reason", OLD."created_by_id", OLD."created_at") THEN
        RAISE EXCEPTION 'avances_paie : seule l''annulation est autorisée';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
