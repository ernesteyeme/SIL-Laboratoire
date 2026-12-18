-- =====================================================================
-- Fiche patient : prescripteur habituel. Il est repris automatiquement sur chaque nouvelle demande
-- (avec l'ESS de la fiche) : la demande garde sa propre copie pour le reçu, le bon de résultats,
-- les statistiques et la rétrocession des médecins. Les patients existants restent sans prescripteur.
-- =====================================================================

ALTER TABLE "patients"
    ADD COLUMN "prescriber_id" UUID,
    ADD CONSTRAINT "patients_prescriber_id_fkey" FOREIGN KEY ("prescriber_id") REFERENCES "prescribers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "patients_prescriber_id_idx" ON "patients"("prescriber_id");
