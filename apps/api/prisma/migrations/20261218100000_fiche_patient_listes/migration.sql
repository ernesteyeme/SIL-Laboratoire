-- =====================================================================
-- Fiche patient : état civil, profession, lieu de prélèvement, catégorie de patient (listes déroulantes).
-- Les listes de profession, lieu de prélèvement et catégorie sont modifiables dans les paramètres du
-- laboratoire ; la valeur choisie est enregistrée en clair sur le patient (l'historique ne dépend pas
-- de la liste). Les patients existants restent sans valeur.
-- =====================================================================

ALTER TABLE "patients"
    ADD COLUMN "marital_status" VARCHAR(20),
    ADD COLUMN "profession" VARCHAR(100),
    ADD COLUMN "sampling_place" VARCHAR(100),
    ADD COLUMN "category" VARCHAR(100),
    ADD CONSTRAINT "patients_marital_status_valid"
        CHECK ("marital_status" IS NULL OR "marital_status" IN ('CELIBATAIRE', 'MARIE', 'DIVORCE', 'VEUF', 'UNION_LIBRE'));

ALTER TABLE "lab_settings"
    ADD COLUMN "profession_options" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "sampling_place_options" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "patient_category_options" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Listes de départ (modifiables ensuite par l'administrateur).
UPDATE "lab_settings" SET
    "profession_options" = ARRAY[
        'Élève / étudiant', 'Enseignant', 'Fonctionnaire', 'Personnel de santé', 'Militaire / policier',
        'Commerçant', 'Agriculteur / éleveur', 'Ouvrier / artisan', 'Chauffeur / transporteur',
        'Ménagère', 'Sans emploi', 'Retraité', 'Enfant non scolarisé', 'Autre'],
    "sampling_place_options" = ARRAY[
        'Laboratoire (sur place)', 'Consultation externe', 'Hospitalisation', 'À domicile', 'Autre structure de santé'],
    "patient_category_options" = ARRAY[
        'Particulier (payant)', 'Assuré / conventionné', 'Programme (pris en charge)', 'Personnel', 'Indigent / gratuit']
WHERE cardinality("profession_options") = 0;
