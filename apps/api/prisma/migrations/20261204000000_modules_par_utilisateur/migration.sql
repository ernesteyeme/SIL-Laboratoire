-- =====================================================================
-- Modules visibles par utilisateur
--   restrict_modules = false : le compte voit tous les modules permis par ses rôles (comportement antérieur) ;
--   restrict_modules = true  : il ne voit que les modules listés (parmi ceux de ses rôles).
-- =====================================================================

ALTER TABLE "users" ADD COLUMN "restrict_modules" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "modules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "users" ADD CONSTRAINT "users_modules_known" CHECK (
    "modules" <@ ARRAY['demandes', 'echantillons', 'paillasses', 'automates', 'caisse', 'finance', 'ciq', 'non-conformites',
                       'indicateurs', 'patients', 'prescripteurs', 'catalogue', 'interoperabilite', 'utilisateurs', 'audit',
                       'parametres']::TEXT[]
);
