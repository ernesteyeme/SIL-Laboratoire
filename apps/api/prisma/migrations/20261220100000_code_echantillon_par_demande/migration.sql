-- =====================================================================
-- Code-barres d'échantillon commun à la demande : tous les tubes d'une demande portent le même n° (2612190001),
-- distingués par leur type d'échantillon (imprimé sur l'étiquette). Unicité : (n°, type d'échantillon).
-- Un nouveau prélèvement après refus reçoit un nouveau n°. Les échantillons existants gardent leur n°.
-- =====================================================================

DROP INDEX IF EXISTS "samples_number_key";
CREATE UNIQUE INDEX "samples_number_sample_type_id_key" ON "samples"("number", "sample_type_id");
CREATE INDEX "samples_number_idx" ON "samples"("number");
