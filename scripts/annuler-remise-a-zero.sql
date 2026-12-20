-- Annule une remise à zéro faite depuis Paramètres : recopie l'archive dans les tables d'activité.
-- À lancer en superutilisateur PostgreSQL : psql -d lims -v archive=raz_AAAAMMJJ_HHMMSS -f annuler-remise-a-zero.sql
-- Refusé si une saisie a été faite depuis la remise à zéro. L'archive est conservée.
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('lims.archive', :'archive', true) \g /dev/null
DO $$
DECLARE
    a text := current_setting('lims.archive');
    t text;
    cols text;
    n bigint;
BEGIN
    IF a !~ '^raz_[0-9]{8}_[0-9]{6}$' OR to_regnamespace(a) IS NULL THEN
        RAISE EXCEPTION 'Archive introuvable : %', a;
    END IF;
    FOREACH t IN ARRAY public.activity_tables() LOOP
        EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', t);
        EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
        IF n > 0 THEN
            RAISE EXCEPTION 'La table % contient déjà % ligne(s) saisie(s) depuis la remise à zéro : rien n''a été modifié.', t, n;
        END IF;
    END LOOP;
    -- Copie à l'identique : ni recalcul ni contrôle par les triggers.
    PERFORM set_config('session_replication_role', 'replica', true);
    DELETE FROM public.counters c
     WHERE c.key IN ('PATIENT', 'ORDER', 'SAMPLE', 'INVOICE', 'RECEIPT', 'CASH_SESSION', 'REPORT', 'QUALITY_ISSUE', 'PRESCRIBER_PAYOUT', 'CASH_OPERATION')
        OR c.key LIKE 'JRN\_%';
    FOREACH t IN ARRAY public.activity_tables() || ARRAY['counters'] LOOP
        IF to_regclass(format('%I.%I', a, t)) IS NULL THEN CONTINUE; END IF;
        SELECT string_agg(quote_ident(s.column_name), ', ' ORDER BY s.ordinal_position) INTO cols
          FROM information_schema.columns s
          JOIN information_schema.columns d ON d.table_schema = 'public' AND d.table_name = s.table_name AND d.column_name = s.column_name
         WHERE s.table_schema = a AND s.table_name = t;
        EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM %I.%I ', t, cols, cols, a, t)
            || CASE WHEN t = 'counters' THEN 'ON CONFLICT (key, period) DO NOTHING' ELSE '' END; -- paie : compteur actuel gardé
    END LOOP;
    PERFORM set_config('session_replication_role', 'origin', true);
    INSERT INTO public.audit_log (action, entity, entity_id, reason)
    VALUES ('RESTORE', 'Database', a, 'Annulation de la remise à zéro par l''administrateur du serveur');
END;
$$;
COMMIT;
\echo Données rétablies.
