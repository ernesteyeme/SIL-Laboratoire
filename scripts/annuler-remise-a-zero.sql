-- Annule une remise à zéro faite depuis Paramètres : recopie l'archive dans les tables.
-- À lancer en superutilisateur PostgreSQL : psql -d lims -v archive=raz_AAAAMMJJ_HHMMSS -f annuler-remise-a-zero.sql
-- Refusé si une saisie a été faite depuis la remise à zéro. L'archive est conservée ; la piste d'audit écrite
-- entre-temps y est ajoutée (table audit_log_apres). Accepte aussi les archives de la version 1.39.0.
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('lims.archive', :'archive', true) \g /dev/null
DO $$
DECLARE
    a text := current_setting('lims.archive');
    tables text[];
    with_audit boolean;
    t text;
    cols text;
    s record;
    n bigint;
    last_hash text;
BEGIN
    IF a !~ '^raz_[0-9]{8}_[0-9]{6}$' OR to_regnamespace(a) IS NULL THEN
        RAISE EXCEPTION 'Archive introuvable : %', a;
    END IF;
    -- Avant la 1.45.0, la remise à zéro vidait aussi les agents de la paie : ils ne sont rétablis que s'ils sont dans l'archive.
    SELECT array_agg(x) INTO tables 
      FROM unnest(public.activity_tables() || ARRAY['grades_paie', 'agents_paie', 'grille_paie']) x WHERE to_regclass(format('%I.%I', a, x)) IS NOT NULL;
    with_audit := 'audit_log' = ANY (tables);
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', t);
        CONTINUE WHEN t = 'audit_log';
        EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
        IF n > 0 THEN
            RAISE EXCEPTION 'La table % contient déjà % ligne(s) saisie(s) depuis la remise à zéro : rien n''a été modifié.', t, n;
        END IF;
    END LOOP;

    -- Copie à l'identique : ni recalcul ni contrôle par les triggers.
    PERFORM set_config('session_replication_role', 'replica', true);
    IF with_audit THEN
        SELECT hash INTO last_hash FROM public.audit_log ORDER BY seq DESC LIMIT 1;
        EXECUTE format('DROP TABLE IF EXISTS %I.audit_log_apres', a);
        EXECUTE format('CREATE TABLE %I.audit_log_apres AS TABLE public.audit_log', a);
        TRUNCATE public.audit_log;
    END IF;
    DELETE FROM public.counters
     WHERE key IN ('PATIENT', 'ORDER', 'SAMPLE', 'INVOICE', 'RECEIPT', 'CASH_SESSION', 'REPORT', 'QUALITY_ISSUE', 'PRESCRIBER_PAYOUT', 'CASH_OPERATION')
        OR key LIKE 'JRN\_%' OR ('bulletins_paie' = ANY (tables) AND key LIKE 'PAYROLL\_%' AND (key <> 'PAYROLL_AGENT' OR 'agents_paie' = ANY (tables)));
    FOREACH t IN ARRAY tables || ARRAY['counters'] LOOP
        SELECT string_agg(quote_ident(x.column_name), ', ' ORDER BY x.ordinal_position) INTO cols
          FROM information_schema.columns x
          JOIN information_schema.columns d ON d.table_schema = 'public' AND d.table_name = x.table_name AND d.column_name = x.column_name
         WHERE x.table_schema = a AND x.table_name = t;
        EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM %I.%I ', t, cols, cols, a, t)
            || CASE WHEN t = 'counters' THEN 'ON CONFLICT (key, period) DO NOTHING' ELSE '' END;
        -- Les numéros internes automatiques reprennent après le dernier rétabli.
        FOR s IN SELECT x.column_name AS col, pg_get_serial_sequence(format('public.%I', t), x.column_name) AS seq
                   FROM information_schema.columns x
                  WHERE x.table_schema = 'public' AND x.table_name = t AND pg_get_serial_sequence(format('public.%I', t), x.column_name) IS NOT NULL LOOP
            EXECUTE format('SELECT setval(%L, coalesce(max(%I), 1), max(%I) IS NOT NULL) FROM public.%I', s.seq, s.col, s.col, t);
        END LOOP;
    END LOOP;
    PERFORM set_config('session_replication_role', 'origin', true);
    -- Agent conservé par la remise à zéro puis supprimé depuis : ses bulletins et avances n'auraient plus de titulaire.
    IF EXISTS (SELECT 1 FROM (SELECT agent_id FROM public.bulletins_paie UNION SELECT agent_id FROM public.avances_paie) x
                WHERE NOT EXISTS (SELECT 1 FROM public.agents_paie g WHERE g.id = x.agent_id)) THEN
        RAISE EXCEPTION 'Un agent de la paie présent dans l''archive a été supprimé depuis la remise à zéro : rien n''a été modifié.';
    END IF;

    INSERT INTO public.audit_log (action, entity, entity_id, after, reason)
    VALUES ('RESTORE', 'Database', a,
            CASE WHEN with_audit THEN jsonb_build_object('auditApresRemiseAZero', a || '.audit_log_apres', 'derniereEmpreinte', last_hash) END,
            'Annulation de la remise à zéro par l''administrateur du serveur');
END;
$$;
COMMIT;
\echo Données rétablies.
