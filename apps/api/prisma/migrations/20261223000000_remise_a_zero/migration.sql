-- Remise à zéro des données d'activité depuis Paramètres (v1.39.0).
-- Le rôle applicatif lims_app ne peut ni vider les tables ni contourner les triggers d'immuabilité. Il peut seulement
-- appeler ces fonctions, qui copient d'abord toutes les lignes dans un schéma d'archive qu'il ne peut ni lire ni modifier.

CREATE FUNCTION activity_tables() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
    SELECT ARRAY['patients', 'lab_orders', 'order_items', 'samples', 'non_conformities',
        'test_results', 'critical_alerts', 'result_amendments', 'reports',
        'invoices', 'invoice_lines', 'payments', 'cash_sessions', 'cash_operations', 'prescriber_payouts',
        'journal_entries', 'journal_lines',
        'quality_issues', 'instrument_messages', 'instrument_results', 'interop_runs', 'vlsm_submissions',
        'section_notifications', 'notification_reads'];
$$;

CREATE FUNCTION activity_reset() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
    v_tables  text[] := public.activity_tables();
    v_list    text;
    v_archive text;
    t         text;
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

    -- Sans CASCADE : si une table non prévue dépend de celles-ci, tout est annulé.
    EXECUTE 'TRUNCATE TABLE ' || v_list;
    DELETE FROM public.counters
     WHERE key IN ('PATIENT', 'ORDER', 'SAMPLE', 'INVOICE', 'RECEIPT', 'CASH_SESSION', 'REPORT', 'QUALITY_ISSUE', 'PRESCRIBER_PAYOUT', 'CASH_OPERATION')
        OR key LIKE 'JRN\_%';
    ALTER SEQUENCE public.patient_code_seq RESTART WITH 1;
    RETURN v_archive;
END;
$$;

REVOKE ALL ON FUNCTION activity_reset() FROM PUBLIC;
