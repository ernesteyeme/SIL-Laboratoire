-- =====================================================================
-- Appareils et techniques par service. Lors de la saisie des résultats, le technicien choisit l'appareil
-- utilisé pour chaque examen ; l'appareil et sa technique sont figés sur l'examen (traçabilité ISO 15189)
-- et imprimés sur le bon de résultats sous le nom de l'examen.
-- =====================================================================

CREATE TABLE "lab_equipment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "section_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "technique" VARCHAR(150) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lab_equipment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lab_equipment_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "lab_sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "lab_equipment_section_id_name_key" ON "lab_equipment"("section_id", "name");

ALTER TABLE "order_items"
    ADD COLUMN "equipment_id" UUID,
    ADD COLUMN "equipment_name" VARCHAR(120),
    ADD COLUMN "technique" VARCHAR(150),
    ADD CONSTRAINT "order_items_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "lab_equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
