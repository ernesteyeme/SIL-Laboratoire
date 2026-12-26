-- Antibiogramme : liste des antibiotiques (catalogue), germes isolés et sensibilité, dans les services concernés.
ALTER TABLE "lab_sections" ADD COLUMN "antibiogram" BOOLEAN NOT NULL DEFAULT false;
UPDATE "lab_sections" SET "antibiogram" = true
 WHERE "name" ~* '(microbiolog|bact[ée]riolog|parasitolog)' OR "code" IN ('MICRO', 'PARASITO');

CREATE TABLE "antibiotics" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(10) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "family" VARCHAR(100) NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 1000,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "antibiotics_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "antibiotics_code_key" ON "antibiotics"("code");

CREATE TABLE "antibiogram_isolates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_item_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "germ" VARCHAR(150) NOT NULL,
    "count" VARCHAR(60),
    "standard" VARCHAR(10) NOT NULL,
    "comment" VARCHAR(500),
    "entered_by_id" UUID NOT NULL,
    "entered_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "antibiogram_isolates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "antibiogram_isolates_standard_check" CHECK ("standard" IN ('EUCAST', 'CLSI')),
    CONSTRAINT "antibiogram_isolates_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "antibiogram_isolates_order_item_id_position_key" ON "antibiogram_isolates"("order_item_id", "position");

CREATE TABLE "antibiogram_lines" (
    "isolate_id" UUID NOT NULL,
    "antibiotic_id" UUID NOT NULL,
    "antibiotic_name" VARCHAR(100) NOT NULL,
    "family" VARCHAR(100) NOT NULL,
    "position" INTEGER NOT NULL,
    "interpretation" CHAR(1) NOT NULL,
    "diameter" INTEGER,
    "mic" VARCHAR(20),
    CONSTRAINT "antibiogram_lines_pkey" PRIMARY KEY ("isolate_id", "antibiotic_id"),
    CONSTRAINT "antibiogram_lines_interpretation_check" CHECK ("interpretation" IN ('S', 'I', 'R')),
    CONSTRAINT "antibiogram_lines_diameter_check" CHECK ("diameter" BETWEEN 0 AND 99),
    CONSTRAINT "antibiogram_lines_isolate_id_fkey" FOREIGN KEY ("isolate_id") REFERENCES "antibiogram_isolates"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "antibiogram_lines_antibiotic_id_fkey" FOREIGN KEY ("antibiotic_id") REFERENCES "antibiotics"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "antibiogram_lines_antibiotic_id_idx" ON "antibiogram_lines"("antibiotic_id");

-- Liste de départ (noms seulement, aucun seuil d'interprétation), modifiable dans Catalogue > Antibiotiques.
INSERT INTO "antibiotics" ("code", "name", "family", "display_order") VALUES
    ('PEN', 'Pénicilline G', 'Pénicillines', 10),
    ('AMP', 'Ampicilline', 'Pénicillines', 20),
    ('AMX', 'Amoxicilline', 'Pénicillines', 30),
    ('AMC', 'Amoxicilline + acide clavulanique', 'Pénicillines', 40),
    ('OXA', 'Oxacilline', 'Pénicillines', 50),
    ('TZP', 'Pipéracilline + tazobactam', 'Pénicillines', 60),
    ('CZO', 'Céfazoline', 'Céphalosporines', 70),
    ('CXM', 'Céfuroxime', 'Céphalosporines', 80),
    ('FOX', 'Céfoxitine', 'Céphalosporines', 90),
    ('CFM', 'Céfixime', 'Céphalosporines', 100),
    ('CTX', 'Céfotaxime', 'Céphalosporines', 110),
    ('CRO', 'Ceftriaxone', 'Céphalosporines', 120),
    ('CAZ', 'Ceftazidime', 'Céphalosporines', 130),
    ('FEP', 'Céfépime', 'Céphalosporines', 140),
    ('ETP', 'Ertapénème', 'Carbapénèmes', 150),
    ('IPM', 'Imipénème', 'Carbapénèmes', 160),
    ('MEM', 'Méropénème', 'Carbapénèmes', 170),
    ('GEN', 'Gentamicine', 'Aminosides', 180),
    ('TOB', 'Tobramycine', 'Aminosides', 190),
    ('AMK', 'Amikacine', 'Aminosides', 200),
    ('NAL', 'Acide nalidixique', 'Quinolones', 210),
    ('NOR', 'Norfloxacine', 'Quinolones', 220),
    ('OFX', 'Ofloxacine', 'Quinolones', 230),
    ('CIP', 'Ciprofloxacine', 'Quinolones', 240),
    ('LVX', 'Lévofloxacine', 'Quinolones', 250),
    ('ERY', 'Érythromycine', 'Macrolides et apparentés', 260),
    ('AZM', 'Azithromycine', 'Macrolides et apparentés', 270),
    ('CLI', 'Clindamycine', 'Macrolides et apparentés', 280),
    ('TCY', 'Tétracycline', 'Tétracyclines', 290),
    ('DOX', 'Doxycycline', 'Tétracyclines', 300),
    ('VAN', 'Vancomycine', 'Glycopeptides', 310),
    ('TEC', 'Teicoplanine', 'Glycopeptides', 320),
    ('SXT', 'Triméthoprime + sulfaméthoxazole (cotrimoxazole)', 'Autres', 330),
    ('NIT', 'Nitrofurantoïne', 'Autres', 340),
    ('FOS', 'Fosfomycine', 'Autres', 350),
    ('CHL', 'Chloramphénicol', 'Autres', 360),
    ('RIF', 'Rifampicine', 'Autres', 370),
    ('FUS', 'Acide fusidique', 'Autres', 380),
    ('LNZ', 'Linézolide', 'Autres', 390),
    ('COL', 'Colistine', 'Autres', 400),
    ('MTR', 'Métronidazole', 'Autres', 410);

-- La remise à zéro vide aussi les antibiogrammes (la liste des antibiotiques est gardée).
CREATE OR REPLACE FUNCTION activity_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
    SELECT ARRAY['patients', 'lab_orders', 'order_items', 'samples', 'non_conformities',
        'test_results', 'antibiogram_isolates', 'antibiogram_lines', 'critical_alerts', 'result_amendments', 'complementary_forms', 'reports',
        'invoices', 'invoice_lines', 'payments', 'cash_sessions', 'cash_operations', 'prescriber_payouts',
        'journal_entries', 'journal_lines',
        'quality_issues', 'instrument_messages', 'instrument_results', 'interop_runs', 'vlsm_submissions',
        'section_notifications', 'notification_reads',
        'valeurs_point_paie', 'periodes_paie', 'bulletins_paie',
        'avances_paie', 'remboursements_paie',
        'audit_log'];
$$;
