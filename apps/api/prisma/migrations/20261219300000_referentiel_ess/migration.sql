-- =====================================================================
-- Référentiel géographique : zones de santé (par province) et ESS (par zone de santé), importables depuis un
-- export DHIS2. Remplace la liste des zones tenue dans les paramètres (reprise ci-dessous).
-- =====================================================================

CREATE TABLE "health_zones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "province" VARCHAR(60) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "health_zones_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "health_zones_province_name_key" ON "health_zones"("province", "name");

CREATE TABLE "health_facilities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "health_zone_id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "health_facilities_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "health_facilities_health_zone_id_fkey" FOREIGN KEY ("health_zone_id") REFERENCES "health_zones"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "health_facilities_health_zone_id_name_key" ON "health_facilities"("health_zone_id", "name");

-- Reprise des zones saisies dans les paramètres (v1.29.0).
INSERT INTO "health_zones" ("province", "name")
SELECT DISTINCT e.key, btrim(z.zone)
FROM "lab_settings" s
CROSS JOIN LATERAL jsonb_each(s."health_zone_options") AS e(key, value)
CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(e.value) = 'array' THEN e.value ELSE '[]'::jsonb END) AS z(zone)
WHERE btrim(z.zone) <> ''
ON CONFLICT DO NOTHING;

ALTER TABLE "lab_settings" DROP COLUMN "health_zone_options";
