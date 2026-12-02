-- =====================================================================
-- Finance et comptabilité (SYSCOHADA révisé), partie double
--   * plan comptable et journaux (CA, BQ, MM, OD, AN) ;
--   * écritures équilibrées (contrôle différé), immuables (contre-passation), périodes clôturables ;
--   * opérations de caisse : dépenses, recettes diverses, mouvements de fonds.
-- Les écritures de la caisse existante (paiements, rétrocessions, clôtures) sont reprises
-- automatiquement par l'API au démarrage (comptabilisation idempotente).
-- =====================================================================

-- CreateEnum
CREATE TYPE "CashFlowDirection" AS ENUM ('IN', 'OUT');
CREATE TYPE "CashOperationStatus" AS ENUM ('RECORDED', 'CANCELLED');

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "number" VARCHAR(12) NOT NULL,
    "label" VARCHAR(150) NOT NULL,
    "class" SMALLINT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "journals" (
    "code" VARCHAR(4) NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    CONSTRAINT "journals_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "number" VARCHAR(24) NOT NULL,
    "journal_code" VARCHAR(4) NOT NULL,
    "entry_date" DATE NOT NULL,
    "label" VARCHAR(250) NOT NULL,
    "reference" VARCHAR(100),
    "source_type" VARCHAR(30),
    "source_id" UUID,
    "reversal_of_id" UUID,
    "cash_session_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "journal_lines" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "line_no" SMALLINT NOT NULL,
    "account_id" UUID NOT NULL,
    "label" VARCHAR(250),
    "debit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "currency" VARCHAR(3),
    "foreign_amount" DECIMAL(14,2),
    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "accounting_periods" (
    "period" VARCHAR(7) NOT NULL,
    "closed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_by_id" UUID NOT NULL,
    "note" VARCHAR(500),
    CONSTRAINT "accounting_periods_pkey" PRIMARY KEY ("period")
);

CREATE TABLE "cash_operation_categories" (
    "id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "direction" "CashFlowDirection" NOT NULL,
    "account_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "cash_operation_categories_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cash_operations" (
    "id" UUID NOT NULL,
    "number" VARCHAR(20) NOT NULL,
    "request_key" UUID NOT NULL,
    "direction" "CashFlowDirection" NOT NULL,
    "category_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "tendered_amount" DECIMAL(12,2) NOT NULL,
    "exchange_rate" DECIMAL(14,4),
    "method" "PaymentMethod" NOT NULL,
    "reference" VARCHAR(100),
    "counterparty" VARCHAR(150) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "document_ref" VARCHAR(100),
    "cash_session_id" UUID,
    "performed_by_id" UUID NOT NULL,
    "performed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "CashOperationStatus" NOT NULL DEFAULT 'RECORDED',
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancellation_reason" VARCHAR(500),
    CONSTRAINT "cash_operations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_number_key" ON "accounts"("number");
CREATE INDEX "accounts_class_idx" ON "accounts"("class");
CREATE UNIQUE INDEX "journal_entries_number_key" ON "journal_entries"("number");
CREATE UNIQUE INDEX "journal_entries_reversal_of_id_key" ON "journal_entries"("reversal_of_id");
CREATE UNIQUE INDEX "journal_entries_source_type_source_id_key" ON "journal_entries"("source_type", "source_id");
CREATE INDEX "journal_entries_journal_code_entry_date_idx" ON "journal_entries"("journal_code", "entry_date");
CREATE INDEX "journal_entries_entry_date_idx" ON "journal_entries"("entry_date");
CREATE UNIQUE INDEX "journal_lines_entry_id_line_no_key" ON "journal_lines"("entry_id", "line_no");
CREATE INDEX "journal_lines_account_id_idx" ON "journal_lines"("account_id");
CREATE UNIQUE INDEX "cash_operation_categories_code_key" ON "cash_operation_categories"("code");
CREATE UNIQUE INDEX "cash_operations_number_key" ON "cash_operations"("number");
CREATE UNIQUE INDEX "cash_operations_request_key_key" ON "cash_operations"("request_key");
CREATE INDEX "cash_operations_performed_at_idx" ON "cash_operations"("performed_at");
CREATE INDEX "cash_operations_cash_session_id_idx" ON "cash_operations"("cash_session_id");
CREATE INDEX "cash_operations_category_id_idx" ON "cash_operations"("category_id");

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_journal_code_fkey" FOREIGN KEY ("journal_code") REFERENCES "journals"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_operation_categories" ADD CONSTRAINT "cash_operation_categories_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "cash_operation_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_cash_session_id_fkey" FOREIGN KEY ("cash_session_id") REFERENCES "cash_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Contraintes
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_number_format" CHECK ("number" ~ '^[1-9][0-9]{1,11}$' AND "class" = substr("number", 1, 1)::smallint);
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_one_side" CHECK (
    "debit" >= 0 AND "credit" >= 0 AND (("debit" > 0) <> ("credit" > 0))
    AND (("currency" IS NULL) = ("foreign_amount" IS NULL)) AND ("foreign_amount" IS NULL OR "foreign_amount" > 0)
);
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_complete" CHECK (("source_type" IS NULL) = ("source_id" IS NULL));
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_format" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_amounts_positive" CHECK (
    "amount" > 0 AND "tendered_amount" > 0 AND ("exchange_rate" IS NULL OR "exchange_rate" > 0)
);
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_cash_needs_session" CHECK ("method" <> 'CASH' OR "cash_session_id" IS NOT NULL);
ALTER TABLE "cash_operations" ADD CONSTRAINT "cash_operations_cancellation_complete" CHECK (
    ("status" = 'RECORDED' AND "cancelled_at" IS NULL AND "cancelled_by_id" IS NULL AND "cancellation_reason" IS NULL)
    OR ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL AND "cancelled_by_id" IS NOT NULL AND "cancellation_reason" IS NOT NULL)
);

-- Équilibre de chaque écriture (débit = crédit, au moins deux lignes), contrôlé à la validation de la transaction.
CREATE OR REPLACE FUNCTION journal_entry_check_balance() RETURNS trigger AS $$
DECLARE
    v_debit NUMERIC;
    v_credit NUMERIC;
    v_count INTEGER;
BEGIN
    SELECT COALESCE(SUM("debit"), 0), COALESCE(SUM("credit"), 0), COUNT(*)
      INTO v_debit, v_credit, v_count
      FROM "journal_lines" WHERE "entry_id" = NEW."id";
    IF v_count < 2 OR v_debit <> v_credit THEN
        RAISE EXCEPTION 'Écriture % déséquilibrée (débit %, crédit %, % ligne(s))', NEW."number", v_debit, v_credit, v_count;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER journal_entries_balanced AFTER INSERT ON "journal_entries"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_check_balance();

-- Immuabilité : une écriture se corrige par contre-passation, jamais par modification.
CREATE OR REPLACE FUNCTION journal_reject_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% : modification ou suppression interdite (contre-passer l''écriture)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entries_immutable BEFORE UPDATE OR DELETE ON "journal_entries"
    FOR EACH ROW EXECUTE FUNCTION journal_reject_mutation();
CREATE TRIGGER journal_lines_immutable BEFORE UPDATE OR DELETE ON "journal_lines"
    FOR EACH ROW EXECUTE FUNCTION journal_reject_mutation();

-- Lignes : on ne peut en ajouter qu'à une écriture créée dans la même transaction.
CREATE OR REPLACE FUNCTION journal_lines_same_transaction() RETURNS trigger AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM "journal_entries" e WHERE e."id" = NEW."entry_id" AND e."xmin" = pg_current_xact_id()::xid) THEN
        RAISE EXCEPTION 'journal_lines : ajout de ligne à une écriture déjà validée interdit';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_lines_append_guard BEFORE INSERT ON "journal_lines"
    FOR EACH ROW EXECUTE FUNCTION journal_lines_same_transaction();

-- Période clôturée : aucune écriture datée d'un mois clôturé.
CREATE OR REPLACE FUNCTION journal_entries_period_open() RETURNS trigger AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM "accounting_periods" WHERE "period" = to_char(NEW."entry_date", 'YYYY-MM')) THEN
        RAISE EXCEPTION 'La période % est clôturée : écriture % refusée', to_char(NEW."entry_date", 'YYYY-MM'), NEW."number";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entries_period_guard BEFORE INSERT ON "journal_entries"
    FOR EACH ROW EXECUTE FUNCTION journal_entries_period_open();

-- Opérations de caisse : jamais supprimées ; seule l'annulation (une fois) est permise.
CREATE OR REPLACE FUNCTION cash_operations_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'cash_operations : suppression interdite (annuler l''opération)';
    END IF;
    IF OLD."status" = 'CANCELLED' THEN
        RAISE EXCEPTION 'cash_operations : opération déjà annulée';
    END IF;
    IF (NEW."number", NEW."request_key", NEW."direction", NEW."category_id", NEW."amount", NEW."currency", NEW."tendered_amount",
        NEW."exchange_rate", NEW."method", NEW."reference", NEW."counterparty", NEW."description", NEW."document_ref",
        NEW."cash_session_id", NEW."performed_by_id", NEW."performed_at")
       IS DISTINCT FROM
       (OLD."number", OLD."request_key", OLD."direction", OLD."category_id", OLD."amount", OLD."currency", OLD."tendered_amount",
        OLD."exchange_rate", OLD."method", OLD."reference", OLD."counterparty", OLD."description", OLD."document_ref",
        OLD."cash_session_id", OLD."performed_by_id", OLD."performed_at") THEN
        RAISE EXCEPTION 'cash_operations : seule l''annulation est autorisée';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER cash_operations_immutable BEFORE UPDATE OR DELETE ON "cash_operations"
    FOR EACH ROW EXECUTE FUNCTION cash_operations_guard();

-- ---------------------------------------------------------------------
-- Données de référence
-- ---------------------------------------------------------------------
INSERT INTO "journals" ("code", "label") VALUES
    ('CA', 'Caisse'),
    ('BQ', 'Banque'),
    ('MM', 'Monnaie électronique (mobile money)'),
    ('OD', 'Opérations diverses'),
    ('AN', 'À-nouveaux');

-- Plan comptable de démarrage (SYSCOHADA révisé), adapté à un laboratoire d'analyses médicales.
-- is_system = utilisé par la comptabilisation automatique (ne peut pas être désactivé).
INSERT INTO "accounts" ("id", "number", "label", "class", "is_system", "updated_at")
SELECT gen_random_uuid(), v.number, v.label, substr(v.number, 1, 1)::smallint, v.sys, CURRENT_TIMESTAMP
FROM (VALUES
    ('101',  'Capital social', false),
    ('1013', 'Capital souscrit, appelé, versé', false),
    ('121',  'Report à nouveau créditeur', false),
    ('129',  'Report à nouveau débiteur', false),
    ('131',  'Résultat net : bénéfice', false),
    ('139',  'Résultat net : perte', false),
    ('162',  'Emprunts auprès des établissements de crédit', false),
    ('2411', 'Matériel de laboratoire (automates, équipements)', false),
    ('2441', 'Matériel de bureau', false),
    ('2442', 'Matériel informatique', false),
    ('2444', 'Mobilier de bureau', false),
    ('245',  'Matériel de transport', false),
    ('2841', 'Amortissements du matériel', false),
    ('331',  'Matières consommables (réactifs, consommables de laboratoire)', false),
    ('401',  'Fournisseurs', false),
    ('4111', 'Clients — patients', false),
    ('4112', 'Clients — organismes payeurs (tiers payant)', false),
    ('421',  'Personnel, rémunérations dues', false),
    ('431',  'Sécurité sociale', false),
    ('447',  'État, impôts retenus à la source', false),
    ('4621', 'Associés, comptes courants', false),
    ('4671', 'Prescripteurs — rétrocessions à payer', true),
    ('471',  'Débiteurs et créditeurs divers', false),
    ('513',  'Chèques à encaisser', true),
    ('5211', 'Banque principale', true),
    ('552',  'Monnaie électronique — mobile money', true),
    ('5711', 'Caisse principale (devise de base)', true),
    ('5712', 'Caisse en devise secondaire', true),
    ('585',  'Virements de fonds', false),
    ('6041', 'Achats de réactifs et consommables de laboratoire', false),
    ('6051', 'Eau', false),
    ('6052', 'Électricité', false),
    ('6053', 'Carburant et autres énergies (groupe électrogène)', false),
    ('6054', 'Fournitures d''entretien', false),
    ('6055', 'Fournitures de bureau', false),
    ('6181', 'Voyages et déplacements', false),
    ('622',  'Locations et charges locatives', false),
    ('624',  'Entretien, réparations, maintenance', false),
    ('625',  'Primes d''assurance', false),
    ('628',  'Frais de télécommunications (téléphone, internet)', false),
    ('6322', 'Rétrocessions aux prescripteurs', true),
    ('6324', 'Honoraires', false),
    ('631',  'Frais bancaires', false),
    ('641',  'Impôts et taxes directs', false),
    ('658',  'Charges diverses (dont manquants de caisse)', true),
    ('661',  'Rémunérations directes versées au personnel', false),
    ('664',  'Charges sociales', false),
    ('681',  'Dotations aux amortissements', false),
    ('7061', 'Prestations d''analyses de biologie médicale', true),
    ('758',  'Produits divers (dont excédents de caisse)', true)
) AS v(number, label, sys);

INSERT INTO "cash_operation_categories" ("id", "code", "label", "direction", "account_id", "sort_order")
SELECT gen_random_uuid(), v.code, v.label, v.direction::"CashFlowDirection", a."id", v.ord
FROM (VALUES
    ('REACTIFS',   'Achat de réactifs et consommables', 'OUT', '6041', 10),
    ('FOURN_BUR',  'Fournitures de bureau', 'OUT', '6055', 20),
    ('ENTRETIEN',  'Produits d''entretien', 'OUT', '6054', 30),
    ('CARBURANT',  'Carburant / groupe électrogène', 'OUT', '6053', 40),
    ('ELEC_EAU',   'Électricité', 'OUT', '6052', 50),
    ('EAU',        'Eau', 'OUT', '6051', 55),
    ('TELECOM',    'Téléphone, internet', 'OUT', '628', 60),
    ('TRANSPORT',  'Transport, déplacements', 'OUT', '6181', 70),
    ('MAINTENANCE','Maintenance, réparations', 'OUT', '624', 80),
    ('LOYER',      'Loyer', 'OUT', '622', 90),
    ('SALAIRES',   'Salaires et primes', 'OUT', '661', 100),
    ('HONORAIRES', 'Honoraires', 'OUT', '6324', 110),
    ('IMPOTS',     'Impôts et taxes', 'OUT', '641', 120),
    ('FRAIS_BQ',   'Frais bancaires', 'OUT', '631', 130),
    ('FOURNISSEUR','Règlement fournisseur', 'OUT', '401', 140),
    ('VERS_BANQUE','Versement en banque', 'OUT', '5211', 150),
    ('DIVERS_OUT', 'Autres dépenses', 'OUT', '658', 190),
    ('RETRAIT_BQ', 'Retrait bancaire (approvisionnement caisse)', 'IN', '5211', 10),
    ('APPORT',     'Apport du promoteur', 'IN', '4621', 20),
    ('DIVERS_IN',  'Autres recettes', 'IN', '758', 90)
) AS v(code, label, direction, account, ord)
JOIN "accounts" a ON a."number" = v.account;
