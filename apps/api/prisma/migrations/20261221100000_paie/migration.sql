-- =====================================================================
-- Paie et primes des agents
--   Salaire de base = indice × valeur du point
--   Prime           = enveloppe mensuelle × pourcentage de l'agent
--   Net             = base + prime + autre gain − absences − sanction − avances et prêts
--
--   * grille_paie et valeurs_point_paie : barèmes historisés (ajout seul, date d'effet par mois) ;
--   * bulletins_paie : copie figée de tous les paramètres du calcul ;
--   * un mois clôturé est verrouillé en base (aucune modification ni suppression, même hors de l'API) ;
--   * audit_paie : vue de la piste d'audit (audit_log, chaînée et en ajout seul) limitée à la paie.
-- =====================================================================

CREATE TYPE "PayrollPeriodStatus" AS ENUM ('DRAFT', 'CLOSED');
CREATE TYPE "PayrollAdvanceKind" AS ENUM ('ADVANCE', 'LOAN');
CREATE TYPE "PayrollAdvanceStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- Grades ou catégories : valeurs proposées à l'affectation d'un agent.
CREATE TABLE "grades_paie" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "default_index" DECIMAL(10,2) NOT NULL,
    "default_percent" DECIMAL(5,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "grades_paie_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "grades_paie_values" CHECK ("default_index" >= 0 AND "default_percent" BETWEEN 0 AND 100)
);

-- Agents payés par le laboratoire, reliés à leur compte SmartLIS (table users) s'ils en ont un.
CREATE TABLE "agents_paie" (
    "id" UUID NOT NULL,
    "matricule" VARCHAR(20) NOT NULL,
    "user_id" UUID,
    "full_name" VARCHAR(120) NOT NULL,
    "job_title" VARCHAR(100),
    "hired_on" DATE NOT NULL,
    "left_on" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "agents_paie_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agents_paie_dates" CHECK ("left_on" IS NULL OR "left_on" >= "hired_on")
);

-- Grille : indice et pourcentage de chaque agent, par mois d'effet. Jamais modifiée : un changement ajoute une ligne.
CREATE TABLE "grille_paie" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "agent_id" UUID NOT NULL,
    "grade_id" UUID,
    "pay_index" DECIMAL(10,2) NOT NULL,
    "bonus_percent" DECIMAL(5,2) NOT NULL,
    "effective_from" VARCHAR(7) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "grille_paie_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "grille_paie_values" CHECK ("pay_index" >= 0 AND "bonus_percent" BETWEEN 0 AND 100),
    CONSTRAINT "grille_paie_period" CHECK ("effective_from" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);

-- Valeur du point indiciaire (devise de base), par mois d'effet. Ajout seul.
CREATE TABLE "valeurs_point_paie" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "value" DECIMAL(14,4) NOT NULL,
    "effective_from" VARCHAR(7) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "valeurs_point_paie_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "valeurs_point_paie_value" CHECK ("value" > 0),
    CONSTRAINT "valeurs_point_paie_period" CHECK ("effective_from" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);

CREATE TABLE "periodes_paie" (
    "id" UUID NOT NULL,
    "period" VARCHAR(7) NOT NULL,
    "status" "PayrollPeriodStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" VARCHAR(3) NOT NULL,
    "point_value" DECIMAL(14,4) NOT NULL,
    "bonus_envelope" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "working_days" SMALLINT NOT NULL DEFAULT 26,
    "note" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_by_id" UUID,
    "closed_at" TIMESTAMPTZ(6),
    CONSTRAINT "periodes_paie_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "periodes_paie_format" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "periodes_paie_values" CHECK ("bonus_envelope" >= 0 AND "point_value" > 0 AND "working_days" BETWEEN 1 AND 31),
    CONSTRAINT "periodes_paie_closing" CHECK (
        ("status" = 'DRAFT' AND "closed_at" IS NULL AND "closed_by_id" IS NULL)
        OR ("status" = 'CLOSED' AND "closed_at" IS NOT NULL AND "closed_by_id" IS NOT NULL)
    )
);

CREATE TABLE "bulletins_paie" (
    "id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    -- BP-2026-000001, attribué à la clôture
    "number" VARCHAR(20),
    -- Copie figée des paramètres
    "matricule" VARCHAR(20) NOT NULL,
    "full_name" VARCHAR(120) NOT NULL,
    "job_title" VARCHAR(100),
    "grade_label" VARCHAR(100),
    "pay_index" DECIMAL(10,2) NOT NULL,
    "point_value" DECIMAL(14,4) NOT NULL,
    "bonus_percent" DECIMAL(5,2) NOT NULL,
    -- Gains
    "base_salary" DECIMAL(14,2) NOT NULL,
    "bonus" DECIMAL(14,2) NOT NULL,
    "other_gain" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "other_gain_label" VARCHAR(200),
    "gross" DECIMAL(14,2) NOT NULL,
    -- Retenues
    "absence_days" DECIMAL(4,1) NOT NULL DEFAULT 0,
    "absence_deduction" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "sanction" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "sanction_label" VARCHAR(200),
    "advance_repayment" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total_deductions" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "net" DECIMAL(14,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "bulletins_paie_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bulletins_paie_positive" CHECK (
        "base_salary" >= 0 AND "bonus" >= 0 AND "other_gain" >= 0 AND "absence_days" BETWEEN 0 AND 31
        AND "absence_deduction" >= 0 AND "sanction" >= 0 AND "advance_repayment" >= 0
    ),
    CONSTRAINT "bulletins_paie_totals" CHECK (
        "gross" = "base_salary" + "bonus" + "other_gain"
        AND "total_deductions" = "absence_deduction" + "sanction" + "advance_repayment"
        AND "net" = "gross" - "total_deductions"
    ),
    -- Un bulletin définitif (numéroté) n'est jamais négatif
    CONSTRAINT "bulletins_paie_final_net" CHECK ("number" IS NULL OR "net" >= 0),
    CONSTRAINT "bulletins_paie_labels" CHECK (
        ("other_gain" = 0 OR "other_gain_label" IS NOT NULL) AND ("sanction" = 0 OR "sanction_label" IS NOT NULL)
    )
);

CREATE TABLE "avances_paie" (
    "id" UUID NOT NULL,
    -- AV-2026-000001
    "number" VARCHAR(20) NOT NULL,
    "request_key" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "kind" "PayrollAdvanceKind" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    -- Retenue mensuelle proposée
    "installment" DECIMAL(14,2) NOT NULL,
    "first_period" VARCHAR(7) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "PayrollAdvanceStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancellation_reason" VARCHAR(500),
    CONSTRAINT "avances_paie_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "avances_paie_values" CHECK ("amount" > 0 AND "installment" > 0 AND "installment" <= "amount"),
    CONSTRAINT "avances_paie_period" CHECK ("first_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    CONSTRAINT "avances_paie_cancellation" CHECK (
        ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL AND "cancelled_by_id" IS NOT NULL AND "cancellation_reason" IS NOT NULL)
    )
);

-- Remboursements retenus sur les bulletins (définitifs à la clôture).
CREATE TABLE "remboursements_paie" (
    "id" UUID NOT NULL,
    "slip_id" UUID NOT NULL,
    "advance_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    -- Montant saisi à la main dans le brouillon : conservé lors des recalculs
    "is_manual" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "remboursements_paie_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "remboursements_paie_amount" CHECK ("amount" >= 0)
);

CREATE UNIQUE INDEX "grades_paie_code_key" ON "grades_paie"("code");
CREATE UNIQUE INDEX "agents_paie_matricule_key" ON "agents_paie"("matricule");
CREATE UNIQUE INDEX "agents_paie_user_id_key" ON "agents_paie"("user_id");
CREATE INDEX "grille_paie_agent_id_effective_from_idx" ON "grille_paie"("agent_id", "effective_from");
CREATE INDEX "valeurs_point_paie_effective_from_idx" ON "valeurs_point_paie"("effective_from");
CREATE UNIQUE INDEX "periodes_paie_period_key" ON "periodes_paie"("period");
-- Un seul brouillon à la fois
CREATE UNIQUE INDEX "periodes_paie_one_draft" ON "periodes_paie"("status") WHERE "status" = 'DRAFT';
CREATE UNIQUE INDEX "bulletins_paie_number_key" ON "bulletins_paie"("number");
CREATE UNIQUE INDEX "bulletins_paie_period_id_agent_id_key" ON "bulletins_paie"("period_id", "agent_id");
CREATE INDEX "bulletins_paie_agent_id_idx" ON "bulletins_paie"("agent_id");
CREATE UNIQUE INDEX "avances_paie_number_key" ON "avances_paie"("number");
CREATE UNIQUE INDEX "avances_paie_request_key_key" ON "avances_paie"("request_key");
CREATE INDEX "avances_paie_agent_id_idx" ON "avances_paie"("agent_id");
CREATE UNIQUE INDEX "remboursements_paie_slip_id_advance_id_key" ON "remboursements_paie"("slip_id", "advance_id");
CREATE INDEX "remboursements_paie_advance_id_idx" ON "remboursements_paie"("advance_id");

ALTER TABLE "agents_paie" ADD CONSTRAINT "agents_paie_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "grille_paie" ADD CONSTRAINT "grille_paie_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents_paie"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "grille_paie" ADD CONSTRAINT "grille_paie_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades_paie"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "grille_paie" ADD CONSTRAINT "grille_paie_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "valeurs_point_paie" ADD CONSTRAINT "valeurs_point_paie_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "periodes_paie" ADD CONSTRAINT "periodes_paie_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "periodes_paie" ADD CONSTRAINT "periodes_paie_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "bulletins_paie" ADD CONSTRAINT "bulletins_paie_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "periodes_paie"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bulletins_paie" ADD CONSTRAINT "bulletins_paie_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents_paie"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "avances_paie" ADD CONSTRAINT "avances_paie_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents_paie"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "avances_paie" ADD CONSTRAINT "avances_paie_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "avances_paie" ADD CONSTRAINT "avances_paie_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "remboursements_paie" ADD CONSTRAINT "remboursements_paie_slip_id_fkey" FOREIGN KEY ("slip_id") REFERENCES "bulletins_paie"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "remboursements_paie" ADD CONSTRAINT "remboursements_paie_advance_id_fkey" FOREIGN KEY ("advance_id") REFERENCES "avances_paie"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------
-- Verrouillage en base
-- ---------------------------------------------------------------------

-- Période clôturée : plus aucune modification ni suppression (pas de réouverture).
CREATE FUNCTION paie_period_guard() RETURNS trigger AS $$
BEGIN
    IF OLD."status" = 'CLOSED' THEN
        RAISE EXCEPTION 'Paie % clôturée : modification ou suppression interdite', OLD."period";
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    IF NEW."period" <> OLD."period" THEN
        RAISE EXCEPTION 'periodes_paie : le mois d''une paie ne change pas';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER periodes_paie_locked BEFORE UPDATE OR DELETE ON "periodes_paie"
    FOR EACH ROW EXECUTE FUNCTION paie_period_guard();

CREATE FUNCTION paie_slip_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND EXISTS (SELECT 1 FROM "periodes_paie" WHERE "id" = OLD."period_id" AND "status" = 'CLOSED') THEN
        RAISE EXCEPTION 'Bulletin de paie % clôturé : modification ou suppression interdite', COALESCE(OLD."number", OLD."id"::text);
    END IF;
    IF TG_OP <> 'DELETE' AND EXISTS (SELECT 1 FROM "periodes_paie" WHERE "id" = NEW."period_id" AND "status" = 'CLOSED') THEN
        RAISE EXCEPTION 'Période de paie clôturée : ajout ou modification de bulletin interdit';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER bulletins_paie_locked BEFORE INSERT OR UPDATE OR DELETE ON "bulletins_paie"
    FOR EACH ROW EXECUTE FUNCTION paie_slip_guard();

CREATE FUNCTION paie_repayment_guard() RETURNS trigger AS $$
DECLARE
    v_slips UUID[] := CASE TG_OP WHEN 'INSERT' THEN ARRAY[NEW."slip_id"] WHEN 'DELETE' THEN ARRAY[OLD."slip_id"] ELSE ARRAY[OLD."slip_id", NEW."slip_id"] END;
BEGIN
    IF EXISTS (
        SELECT 1 FROM "bulletins_paie" b JOIN "periodes_paie" p ON p."id" = b."period_id"
        WHERE b."id" = ANY (v_slips) AND p."status" = 'CLOSED'
    ) THEN
        RAISE EXCEPTION 'Période de paie clôturée : remboursement non modifiable';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER remboursements_paie_locked BEFORE INSERT OR UPDATE OR DELETE ON "remboursements_paie"
    FOR EACH ROW EXECUTE FUNCTION paie_repayment_guard();

-- Barèmes : ajout seul, et jamais avec effet sur un mois déjà clôturé.
CREATE FUNCTION paie_scale_period_open() RETURNS trigger AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "periodes_paie" WHERE "status" = 'CLOSED' AND "period" >= NEW."effective_from") THEN
        RAISE EXCEPTION '% : effet au % refusé, une paie de ce mois ou d''un mois suivant est clôturée', TG_TABLE_NAME, NEW."effective_from";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER grille_paie_period_open BEFORE INSERT ON "grille_paie"
    FOR EACH ROW EXECUTE FUNCTION paie_scale_period_open();
CREATE TRIGGER valeurs_point_paie_period_open BEFORE INSERT ON "valeurs_point_paie"
    FOR EACH ROW EXECUTE FUNCTION paie_scale_period_open();

CREATE FUNCTION paie_reject_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% : opération % interdite (historique de paie en ajout seul)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER grille_paie_append_only BEFORE UPDATE OR DELETE ON "grille_paie"
    FOR EACH ROW EXECUTE FUNCTION paie_reject_mutation();
CREATE TRIGGER valeurs_point_paie_append_only BEFORE UPDATE OR DELETE ON "valeurs_point_paie"
    FOR EACH ROW EXECUTE FUNCTION paie_reject_mutation();
CREATE TRIGGER grille_paie_no_truncate BEFORE TRUNCATE ON "grille_paie"
    FOR EACH STATEMENT EXECUTE FUNCTION paie_reject_mutation();
CREATE TRIGGER valeurs_point_paie_no_truncate BEFORE TRUNCATE ON "valeurs_point_paie"
    FOR EACH STATEMENT EXECUTE FUNCTION paie_reject_mutation();
CREATE TRIGGER periodes_paie_no_truncate BEFORE TRUNCATE ON "periodes_paie"
    FOR EACH STATEMENT EXECUTE FUNCTION paie_reject_mutation();
CREATE TRIGGER bulletins_paie_no_truncate BEFORE TRUNCATE ON "bulletins_paie"
    FOR EACH STATEMENT EXECUTE FUNCTION paie_reject_mutation();
CREATE TRIGGER remboursements_paie_no_truncate BEFORE TRUNCATE ON "remboursements_paie"
    FOR EACH STATEMENT EXECUTE FUNCTION paie_reject_mutation();

-- Avances et prêts : jamais supprimés ; seule l'annulation (une fois) est permise.
CREATE FUNCTION paie_advance_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'avances_paie : suppression interdite (annuler l''avance)';
    END IF;
    IF OLD."status" = 'CANCELLED' THEN
        RAISE EXCEPTION 'avances_paie : avance % déjà annulée', OLD."number";
    END IF;
    IF (NEW."number", NEW."request_key", NEW."agent_id", NEW."kind", NEW."amount", NEW."installment", NEW."first_period", NEW."reason", NEW."created_by_id", NEW."created_at")
       IS DISTINCT FROM
       (OLD."number", OLD."request_key", OLD."agent_id", OLD."kind", OLD."amount", OLD."installment", OLD."first_period", OLD."reason", OLD."created_by_id", OLD."created_at") THEN
        RAISE EXCEPTION 'avances_paie : seule l''annulation est autorisée';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER avances_paie_guard BEFORE UPDATE OR DELETE ON "avances_paie"
    FOR EACH ROW EXECUTE FUNCTION paie_advance_guard();

-- ---------------------------------------------------------------------
-- Module « paie » attribuable aux comptes
-- ---------------------------------------------------------------------
ALTER TABLE "users" DROP CONSTRAINT "users_modules_known";
ALTER TABLE "users" ADD CONSTRAINT "users_modules_known" CHECK (
    "modules" <@ ARRAY['demandes', 'echantillons', 'paillasses', 'automates', 'caisse', 'finance', 'paie', 'ciq', 'non-conformites',
                       'indicateurs', 'statistiques', 'patients', 'prescripteurs', 'catalogue', 'interoperabilite',
                       'utilisateurs', 'audit', 'parametres']::TEXT[]
);

-- ---------------------------------------------------------------------
-- Journal d'audit de la paie : lecture seule, même données que la piste d'audit chaînée.
-- ---------------------------------------------------------------------
CREATE VIEW "audit_paie" AS
SELECT "seq", "occurred_at", "actor_id", "actor_username", "actor_roles", "action", "entity", "entity_id", "before", "after", "reason", "ip", "hash"
FROM "audit_log"
WHERE "entity" LIKE 'Payroll%';
