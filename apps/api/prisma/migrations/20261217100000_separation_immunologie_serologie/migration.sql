-- =====================================================================
-- Séparation du service « Immunologie – Sérologie » en deux services indépendants :
--   « Immunologie » (code IMMUNO) et « Sérologie » (code SERO).
--
-- Ne s'applique que si le service IMMUNO existe et porte encore un nom combiné (contenant « rologie »
-- après « Immunologie »). Sinon (catalogue déjà séparé, ou nouvelle installation) : rien n'est modifié.
--
--   1. IMMUNO est renommé « Immunologie » ;
--   2. le service SERO « Sérologie » est créé (ou réutilisé s'il existe) et activé ;
--   3. le test rapide VIH (examen TDR-VIH du catalogue de démarrage) passe en Sérologie ;
--      les autres examens restent en Immunologie : l'administrateur déplace ceux qui relèvent de la
--      sérologie (Catalogue → examen → Modifier → Section) ;
--   4. reprise des habilitations : toute personne habilitée à IMMUNO l'est aussi à SERO, pour qu'aucun
--      travail ne s'arrête à la mise à jour ; l'administrateur restreint ensuite chaque compte.
-- Chaque changement est tracé dans la piste d'audit chaînée.
-- =====================================================================

DO $$
DECLARE
    immuno_id UUID;
    old_name  VARCHAR(100);
    sero_id   UUID;
    moved     TEXT[];
BEGIN
    SELECT "id", "name" INTO immuno_id, old_name
    FROM "lab_sections"
    WHERE "code" = 'IMMUNO' AND lower("name") LIKE 'immunologie%' AND lower("name") LIKE '%rologie%' AND lower("name") <> 'immunologie';

    IF immuno_id IS NULL THEN
        RETURN;
    END IF;

    -- 1. Immunologie
    UPDATE "lab_sections" SET "name" = 'Immunologie', "updated_at" = CURRENT_TIMESTAMP WHERE "id" = immuno_id;
    INSERT INTO "audit_log" ("actor_username", "actor_roles", "action", "entity", "entity_id", "before", "after", "reason")
    VALUES ('system', ARRAY[]::"Role"[], 'UPDATE', 'LabSection', immuno_id::text,
            jsonb_build_object('name', old_name), jsonb_build_object('name', 'Immunologie'),
            'Séparation Immunologie / Sérologie (version 1.19.0)');

    -- 2. Sérologie
    SELECT "id" INTO sero_id FROM "lab_sections" WHERE "code" = 'SERO';
    IF sero_id IS NULL THEN
        sero_id := gen_random_uuid();
        INSERT INTO "lab_sections" ("id", "code", "name", "display_order", "is_active", "created_at", "updated_at")
        SELECT sero_id, 'SERO', 'Sérologie', s."display_order" + 5, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        FROM "lab_sections" s WHERE s."id" = immuno_id;
        INSERT INTO "audit_log" ("actor_username", "actor_roles", "action", "entity", "entity_id", "after", "reason")
        VALUES ('system', ARRAY[]::"Role"[], 'CREATE', 'LabSection', sero_id::text,
                jsonb_build_object('code', 'SERO', 'name', 'Sérologie'),
                'Séparation Immunologie / Sérologie (version 1.19.0)');
    ELSE
        UPDATE "lab_sections" SET "is_active" = true, "updated_at" = CURRENT_TIMESTAMP WHERE "id" = sero_id;
    END IF;

    -- 3. Test rapide VIH → Sérologie
    WITH m AS (
        UPDATE "exams" SET "section_id" = sero_id, "updated_at" = CURRENT_TIMESTAMP
        WHERE "section_id" = immuno_id AND "code" IN ('TDR-VIH')
        RETURNING "id", "code"
    )
    SELECT array_agg("code") INTO moved FROM m;
    IF moved IS NOT NULL THEN
        INSERT INTO "audit_log" ("actor_username", "actor_roles", "action", "entity", "entity_id", "before", "after", "reason")
        SELECT 'system', ARRAY[]::"Role"[], 'UPDATE', 'Exam', e."id"::text,
               jsonb_build_object('section', 'IMMUNO'), jsonb_build_object('section', 'SERO'),
               'Séparation Immunologie / Sérologie (version 1.19.0)'
        FROM "exams" e WHERE e."code" = ANY (moved);
    END IF;

    -- 4. Habilitations : IMMUNO → IMMUNO + SERO
    INSERT INTO "user_sections" ("user_id", "section_id")
    SELECT us."user_id", sero_id FROM "user_sections" us WHERE us."section_id" = immuno_id
    ON CONFLICT DO NOTHING;
    INSERT INTO "audit_log" ("actor_username", "actor_roles", "action", "entity", "entity_id", "after", "reason")
    SELECT 'system', ARRAY[]::"Role"[], 'UPDATE', 'User', us."user_id"::text,
           jsonb_build_object('sections', (SELECT jsonb_agg(s."code" ORDER BY s."display_order", s."code")
                                           FROM "user_sections" x JOIN "lab_sections" s ON s."id" = x."section_id"
                                           WHERE x."user_id" = us."user_id")),
           'Séparation Immunologie / Sérologie (version 1.19.0) : habilitation Sérologie ajoutée, à restreindre par l''administrateur'
    FROM "user_sections" us WHERE us."section_id" = sero_id;
END $$;
