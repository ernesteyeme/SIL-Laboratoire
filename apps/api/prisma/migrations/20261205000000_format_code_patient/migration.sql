-- =====================================================================
-- Format du code patient choisi par l'administrateur
--   Le code est désormais calculé par l'API selon `patient_code_pattern` (ex. PAT-{NNNNNN}, KIN/{AAAA}/{NNNNN})
--   et un compteur sans trou (table counters, clé PATIENT), remis à zéro selon `patient_code_reset`.
--   Reprise : le compteur continue la numérotation actuelle (séquence patient_code_seq), le format par défaut
--   reproduit l'ancien (PAT-000001) : aucun changement visible tant que l'administrateur ne modifie rien.
-- =====================================================================

ALTER TABLE "lab_settings" ADD COLUMN "patient_code_pattern" VARCHAR(40) NOT NULL DEFAULT 'PAT-{NNNNNN}';
ALTER TABLE "lab_settings" ADD COLUMN "patient_code_reset" VARCHAR(10) NOT NULL DEFAULT 'NEVER';
ALTER TABLE "lab_settings" ADD CONSTRAINT "lab_settings_patient_code_reset_valid" CHECK ("patient_code_reset" IN ('NEVER', 'YEARLY', 'MONTHLY', 'DAILY'));
ALTER TABLE "lab_settings" ADD CONSTRAINT "lab_settings_patient_code_pattern_valid" CHECK ("patient_code_pattern" ~ '\{N{3,10}\}');

INSERT INTO "counters" ("key", "period", "value")
SELECT 'PATIENT', 'ALL', s.last_value
FROM (SELECT CASE WHEN is_called THEN last_value ELSE 0 END AS last_value FROM patient_code_seq) s
WHERE s.last_value > 0
ON CONFLICT ("key", "period") DO NOTHING;
