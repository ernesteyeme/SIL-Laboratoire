-- Nom de l'ESS (établissement de soins de santé) d'où vient le patient, saisi à la réception
-- et imprimé sur le reçu et le bon de résultats. Facultatif : les demandes existantes restent sans ESS.
ALTER TABLE "lab_orders" ADD COLUMN "facility_name" VARCHAR(150);
CREATE INDEX "lab_orders_facility_name_idx" ON "lab_orders" ("facility_name");
