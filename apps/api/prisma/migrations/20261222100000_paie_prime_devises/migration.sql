-- =====================================================================
-- Paie : prime seule (sans indice, valeur du point, salaire de base ni autre gain), et montants en CDF ou en USD
--   Prime = enveloppe du mois × pourcentage de l'agent
--   Net   = prime − absences − sanction − avances et prêts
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

-- Devise de chaque avance : jusqu'ici, celle du laboratoire.
ALTER TABLE "avances_paie" ADD COLUMN "currency" VARCHAR(3);
ALTER TABLE "avances_paie" DISABLE TRIGGER "avances_paie_guard";
UPDATE "avances_paie" SET "currency" = COALESCE((SELECT "currency" FROM "lab_settings" WHERE "id" = 1), 'CDF');
ALTER TABLE "avances_paie" ENABLE TRIGGER "avances_paie_guard";
ALTER TABLE "avances_paie" ALTER COLUMN "currency" SET NOT NULL;

-- Retenue dans la devise de l'avance (« amount » est dans la devise de la paie).
ALTER TABLE "remboursements_paie" ADD COLUMN "advance_amount" DECIMAL(14,2);
ALTER TABLE "remboursements_paie" DISABLE TRIGGER "remboursements_paie_locked";
UPDATE "remboursements_paie" SET "advance_amount" = "amount";
ALTER TABLE "remboursements_paie" ENABLE TRIGGER "remboursements_paie_locked";
ALTER TABLE "remboursements_paie" ALTER COLUMN "advance_amount" SET NOT NULL;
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
