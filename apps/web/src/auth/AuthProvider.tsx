import {
  type ChangePasswordRequest,
  type Permission,
  type SessionUser,
  isLocale,
} from '@wcs-rh/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { DataGateway } from '../api';
import { setLocale } from '../i18n';

interface AuthContextValue {
  gateway: DataGateway;
  user: SessionUser | null;
  loading: boolean;
  login(login: string, password: string): Promise<void>;
  logout(): Promise<void>;
  changePassword(request: ChangePasswordRequest): Promise<void>;
  can(permission: Permission): boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ gateway, children }: { gateway: DataGateway; children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  const applyUser = useCallback((u: SessionUser | null) => {
    setUser(u);
    if (u && isLocale(u.locale)) setLocale(u.locale);
  }, []);

  useEffect(() => {
    let active = true;
    gateway
      .restoreSession()
      .then((u) => active && applyUser(u))
      .catch(() => active && applyUser(null))
      .finally(() => active && setLoading(false));
    const off = gateway.onSessionExpired(() => {
      setUser(null);
      queryClient.clear();
    });
    return () => {
      active = false;
      off();
    };
  }, [gateway, applyUser, queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      gateway,
      user,
      loading,
      async login(login, password) {
        applyUser(await gateway.login(login, password));
      },
      async logout() {
        await gateway.logout().catch(() => undefined);
        setUser(null);
        queryClient.clear();
      },
      async changePassword(request) {
        applyUser(await gateway.changePassword(request));
      },
      can(permission) {
        return user?.permissions.includes(permission) ?? false;
      },
    }),
    [gateway, user, loading, applyUser, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
