-- =====================================================================
-- Logo du laboratoire, imprimé en tête des résultats d'analyses.
--   Ligne unique (id = 1) ; PNG ou JPEG, 1 Mo au plus (contrôlé par l'API).
-- =====================================================================

CREATE TABLE "lab_logo" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "data" BYTEA NOT NULL,
    "mime_type" VARCHAR(20) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_id" UUID,

    CONSTRAINT "lab_logo_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lab_logo_single_row" CHECK ("id" = 1),
    CONSTRAINT "lab_logo_mime_type_valid" CHECK ("mime_type" IN ('image/png', 'image/jpeg'))
);
