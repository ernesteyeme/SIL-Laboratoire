-- =====================================================================
-- Fiche patient : province, zone de santé et ESS (établissement de soins de santé) de provenance.
-- Les zones de santé de chaque province sont définies dans les paramètres du laboratoire
-- (objet JSON { "<province>": ["<zone>", …] }). Les patients existants restent sans valeur.
-- =====================================================================

ALTER TABLE "patients"
    ADD COLUMN "province" VARCHAR(60),
    ADD COLUMN "health_zone" VARCHAR(100),
    ADD COLUMN "facility_name" VARCHAR(150);

ALTER TABLE "lab_settings"
    ADD COLUMN "health_zone_options" JSONB NOT NULL DEFAULT '{}'::jsonb;
