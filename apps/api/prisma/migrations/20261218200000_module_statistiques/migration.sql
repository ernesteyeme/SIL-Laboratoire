-- =====================================================================
-- Module « statistiques » (rapports et statistiques par service, v1.17.0) : il manquait dans la liste des
-- modules acceptés par la base. Créer ou modifier un compte limité à certains modules, dont celui-ci,
-- échouait avec une erreur interne.
-- =====================================================================

ALTER TABLE "users" DROP CONSTRAINT "users_modules_known";
ALTER TABLE "users" ADD CONSTRAINT "users_modules_known" CHECK (
    "modules" <@ ARRAY['demandes', 'echantillons', 'paillasses', 'automates', 'caisse', 'finance', 'ciq', 'non-conformites',
                       'indicateurs', 'statistiques', 'patients', 'prescripteurs', 'catalogue', 'interoperabilite',
                       'utilisateurs', 'audit', 'parametres']::TEXT[]
);
