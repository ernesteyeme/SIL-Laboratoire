-- La remise à zéro vide aussi la paie (agents, avances et prêts, bulletins, mois) et la piste d'audit (v1.40.0).
-- Tout est d'abord copié dans l'archive, que l'application ne peut ni lire ni modifier. La nouvelle piste d'audit
-- commence par la trace de la remise à zéro, avec l'empreinte de la dernière entrée archivée.

CREATE OR REPLACE FUNCTION activity_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
    SELECT ARRAY['patients', 'lab_orders', 'order_items', 'samples', 'non_conformities',
        'test_results', 'critical_alerts', 'result_amendments', 'reports',
        'invoices', 'invoice_lines', 'payments', 'cash_sessions', 'cash_operations', 'prescriber_payouts',
        'journal_entries', 'journal_lines',
        'quality_issues', 'instrument_messages', 'instrument_results', 'interop_runs', 'vlsm_submissions',
        'section_notifications', 'notification_reads',
        'grades_paie', 'agents_paie', 'grille_paie', 'valeurs_point_paie', 'periodes_paie', 'bulletins_paie',
        'avances_paie', 'remboursements_paie',
        'audit_log'];
$$;

DROP FUNCTION activity_reset();

CREATE FUNCTION activity_reset() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_tables  text[] := public.activity_tables();
    v_list    text;
    v_archive text;
    v_result  jsonb;
    t         text;
    g         record;
BEGIN
    SELECT string_agg(format('public.%I', x), ', ') INTO v_list FROM unnest(v_tables) x;
    -- Plus aucune écriture entre la copie et le vidage. Abandon si une opération en cours garde une table.
    PERFORM set_config('lock_timeout', '10s', true);
    EXECUTE 'LOCK TABLE ' || v_list || ', public.counters IN ACCESS EXCLUSIVE MODE';

    v_archive := 'raz_' || to_char(clock_timestamp(), 'YYYYMMDD_HH24MISS');
    EXECUTE format('CREATE SCHEMA %I', v_archive);
    EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', v_archive);
    FOREACH t IN ARRAY v_tables || ARRAY['counters'] LOOP
        EXECUTE format('CREATE TABLE %I.%I AS TABLE public.%I', v_archive, t, t);
    END LOOP;
    SELECT jsonb_build_object('archive', v_archive, 'lastSeq', max(a.seq)::text, 'lastHash', (array_agg(a.hash ORDER BY a.seq DESC))[1])
      INTO v_result FROM public.audit_log a;

    -- La paie et l'audit interdisent TRUNCATE par trigger : levé le temps de cette transaction seulement.
    CREATE TEMP TABLE raz_triggers ON COMMIT DROP AS
        SELECT tgrelid::regclass::text AS tbl, tgname::text AS name FROM pg_trigger
         WHERE NOT tgisinternal AND (tgtype & 32) <> 0 AND tgenabled = 'O'
           AND tgrelid IN (SELECT format('public.%I', x)::regclass FROM unnest(v_tables) x);
    FOR g IN SELECT * FROM pg_temp.raz_triggers LOOP
        EXECUTE format('ALTER TABLE %s DISABLE TRIGGER %I', g.tbl, g.name);
    END LOOP;
    -- Sans CASCADE : si une table non prévue dépend de celles-ci, tout est annulé.
    EXECUTE 'TRUNCATE TABLE ' || v_list || ' RESTART IDENTITY';
    FOR g IN SELECT * FROM pg_temp.raz_triggers LOOP
        EXECUTE format('ALTER TABLE %s ENABLE TRIGGER %I', g.tbl, g.name);
    END LOOP;

    DELETE FROM public.counters
     WHERE key IN ('PATIENT', 'ORDER', 'SAMPLE', 'INVOICE', 'RECEIPT', 'CASH_SESSION', 'REPORT', 'QUALITY_ISSUE', 'PRESCRIBER_PAYOUT', 'CASH_OPERATION')
        OR key LIKE 'JRN\_%' OR key LIKE 'PAYROLL\_%';
    ALTER SEQUENCE public.patient_code_seq RESTART WITH 1;
    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION activity_reset() FROM PUBLIC;
