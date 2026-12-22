-- Fiches complémentaires (bons LNRS-F-049 charge virale et LNRS-F-086 PCR-DNA) remplies par le service de l'examen.
ALTER TABLE "exams" ADD COLUMN "complementary_form" VARCHAR(10);
ALTER TABLE "exams" ADD CONSTRAINT "exams_complementary_form_check" CHECK ("complementary_form" IN ('VL', 'EID'));

CREATE TABLE "complementary_forms" (
    "order_item_id" UUID NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "data" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "history" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "complementary_forms_pkey" PRIMARY KEY ("order_item_id"),
    CONSTRAINT "complementary_forms_kind_check" CHECK ("kind" IN ('VL', 'EID'))
);
ALTER TABLE "complementary_forms" ADD CONSTRAINT "complementary_forms_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Examens déjà au catalogue : charge virale VIH et PCR ADN du VIH reconnues par leur libellé (modifiable ensuite au catalogue).
UPDATE "exams" SET "complementary_form" = 'VL'
 WHERE "name" ~* 'charge\s+virale' AND "name" !~* '(VHB|HBV|VHC|HCV|VHD|HDV|h[ée]patit|HPV|CMV|EBV|covid|sars)';
UPDATE "exams" SET "complementary_form" = 'EID'
 WHERE "complementary_form" IS NULL
   AND ("name" ~* '(\mEID\M|diagnostic\s+pr[ée]coce|PCR[^a-z]*(ADN|DNA)|(ADN|DNA)[^a-z]*PCR)')
   AND "name" !~* '(VHB|HBV|VHC|HCV|VHD|HDV|h[ée]patit|HPV|papillom|CMV|EBV|covid|sars|tubercul|\mTB\M|\mBK\M|\mMTB)';

-- La remise à zéro vide aussi les fiches.
CREATE OR REPLACE FUNCTION activity_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
    SELECT ARRAY['patients', 'lab_orders', 'order_items', 'samples', 'non_conformities',
        'test_results', 'critical_alerts', 'result_amendments', 'complementary_forms', 'reports',
        'invoices', 'invoice_lines', 'payments', 'cash_sessions', 'cash_operations', 'prescriber_payouts',
        'journal_entries', 'journal_lines',
        'quality_issues', 'instrument_messages', 'instrument_results', 'interop_runs', 'vlsm_submissions',
        'section_notifications', 'notification_reads',
        'grades_paie', 'agents_paie', 'grille_paie', 'valeurs_point_paie', 'periodes_paie', 'bulletins_paie',
        'avances_paie', 'remboursements_paie',
        'audit_log'];
$$;
