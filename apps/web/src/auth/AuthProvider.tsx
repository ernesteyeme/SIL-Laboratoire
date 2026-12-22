import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isSectionScoped, type AuthResponse, type AuthUser, type ChangePasswordInput, type LoginInput, type Role, hasModule, type AppModule } from '@lims/shared';
import { IdleWarning } from './IdleWarning';
import { endDeadline, isDeadlinePassed, startDeadline } from './idleDeadline';
import { useIdleLogout } from './useIdleLogout';
import { api, onSessionChange, refreshSession, setAccessToken } from '@/lib/api';

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  /** Minutes d'inactivité ayant fermé la session, ou null si elle a été fermée autrement. */
  idleLogoutMinutes: number | null;
  login: (input: LoginInput) => Promise<AuthUser>;
  logout: () => Promise<void>;
  changePassword: (input: ChangePasswordInput) => Promise<void>;
  hasRole: (...roles: Role[]) => boolean;
  /** Module attribué au compte (rôles et sélection de l'administrateur) */
  hasModule: (module: AppModule) => boolean;
  /** Habilitation par service : vrai si l’utilisateur peut saisir/valider dans ce service (rôles non limités : toujours vrai). */
  canActOnSection: (sectionId: string) => boolean;
  /** Services attribués, ou null si le rôle n’est pas limité à des services. */
  allowedSectionIds: string[] | null;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);

  const [idleSeconds, setIdleSeconds] = useState(600);
  const [idleLogoutMinutes, setIdleLogoutMinutes] = useState<number | null>(null);

  const applySession = useCallback((session: AuthResponse | null) => {
    if (session) {
      setAccessToken(session.accessToken);
      setUser(session.user);
      setIdleSeconds(session.idleTimeoutSeconds);
      setIdleLogoutMinutes(null);
      setStatus('authenticated');
    } else {
      setAccessToken(null);
      setUser(null);
      setStatus('anonymous');
    }
  }, []);

  // Restauration de la session au chargement (cookie httpOnly) + écoute des rafraîchissements.
  useEffect(() => {
    const unsubscribe = onSessionChange((session) => {
      applySession(session);
      if (!session) queryClient.clear();
    });
    if (isDeadlinePassed()) {
      // Navigateur rouvert après le délai d'inactivité : la session n'est pas reprise.
      void api<void>('/auth/logout', { method: 'POST', body: { cause: 'IDLE' }, skipRefresh: true })
        .catch(() => undefined)
        .then(() => applySession(null));
    } else {
      void refreshSession();
    }
    return unsubscribe;
  }, [applySession, queryClient]);

  const login = useCallback(
    async (input: LoginInput) => {
      const session = await api<AuthResponse>('/auth/login', { method: 'POST', body: input, skipRefresh: true });
      queryClient.clear();
      startDeadline(session.idleTimeoutSeconds * 1000);
      applySession(session);
      return session.user;
    },
    [applySession, queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await api<void>('/auth/logout', { method: 'POST', skipRefresh: true });
    } finally {
      endDeadline();
      queryClient.clear();
      applySession(null);
    }
  }, [applySession, queryClient]);

  // L'écran est masqué tout de suite ; la révocation côté serveur suit (sans réseau, la session y expire seule).
  const onIdle = useCallback(() => {
    void api<void>('/auth/logout', { method: 'POST', body: { cause: 'IDLE' }, skipRefresh: true }).catch(() => undefined);
    endDeadline();
    queryClient.clear();
    applySession(null);
    setIdleLogoutMinutes(Math.round(idleSeconds / 60));
  }, [applySession, queryClient, idleSeconds]);

  const onEndedElsewhere = useCallback(() => {
    queryClient.clear();
    applySession(null);
  }, [applySession, queryClient]);

  const { secondsLeft, stayConnected } = useIdleLogout({
    enabled: status === 'authenticated',
    timeoutMs: idleSeconds * 1000,
    onIdle,
    onEndedElsewhere,
  });

  const changePassword = useCallback(
    async (input: ChangePasswordInput) => {
      const session = await api<AuthResponse>('/auth/change-password', { method: 'POST', body: input });
      applySession(session);
    },
    [applySession],
  );

  const hasRole = useCallback((...roles: Role[]) => !!user && user.roles.some((r) => roles.includes(r)), [user]);

  const hasModuleAccess = useCallback((module: AppModule) => !!user && hasModule(user.roles, user.modules ?? null, module), [user]);

  const allowedSectionIds = useMemo(() => (user && isSectionScoped(user.roles) ? (user.sectionIds ?? []) : null), [user]);
  const canActOnSection = useCallback(
    (sectionId: string) => allowedSectionIds === null || allowedSectionIds.includes(sectionId),
    [allowedSectionIds],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, idleLogoutMinutes, login, logout, changePassword, hasRole, hasModule: hasModuleAccess, canActOnSection, allowedSectionIds }),
    [status, user, idleLogoutMinutes, login, logout, changePassword, hasRole, hasModuleAccess, canActOnSection, allowedSectionIds],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {secondsLeft !== null && <IdleWarning secondsLeft={secondsLeft} onStay={stayConnected} />}
    </AuthContext.Provider>
  );
}
