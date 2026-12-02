import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { APP_MODULE_INFO, type AppModule, type Role } from '@lims/shared';
import { FullPageSpinner } from '@/components/ui/Spinner';
import { ForbiddenPage } from '@/pages/ForbiddenPage';
import { useAuth } from './useAuth';

export const CHANGE_PASSWORD_PATH = '/changer-mot-de-passe';

interface Props {
  children: ReactNode;
  roles?: Role[];
  /** Module de l'écran : le compte doit l'avoir (rôles et sélection de l'administrateur). */
  module?: AppModule;
}

export function RequireAuth({ children, roles, module }: Props) {
  const { status, user, hasRole, hasModule } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <FullPageSpinner label="Chargement de la session…" />;

  if (status === 'anonymous' || !user) {
    return <Navigate to="/connexion" replace state={{ from: location.pathname + location.search }} />;
  }

  if (user.mustChangePassword && location.pathname !== CHANGE_PASSWORD_PATH) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  }

  if (roles && !hasRole(...roles)) {
    return <ForbiddenPage requiredRoles={roles} />;
  }

  if (module && !hasModule(module)) {
    return <ForbiddenPage requiredRoles={APP_MODULE_INFO[module].roles} moduleLabel={APP_MODULE_INFO[module].label} />;
  }

  return <>{children}</>;
}
