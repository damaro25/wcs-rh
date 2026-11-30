import { useQuery } from '@tanstack/react-query';
import type { EmployeeSummary, Paginated } from '@wcs-rh/shared';
import { useAuth } from '../auth/AuthProvider';

export interface SiteView {
  id: string;
  code: string;
  name: string;
  offlineEnabled: boolean;
}

export interface DepartmentView {
  id: string;
  siteId: string;
  code: string;
  name: string;
}

export interface PositionView {
  id: string;
  departmentId: string;
  code: string;
  title: string;
  category: string;
}

const REFERENTIAL_STALE = 5 * 60_000;

/** Sites visible to the current user (already filtered by the API). */
export function useSites() {
  const { gateway, can } = useAuth();
  return useQuery({
    queryKey: ['sites'],
    queryFn: () => gateway.get<SiteView[]>('/sites'),
    enabled: can('site:read'),
    staleTime: REFERENTIAL_STALE,
  });
}

export function useDepartments(siteId: string | null | undefined) {
  const { gateway, can } = useAuth();
  return useQuery({
    queryKey: ['departments', siteId],
    queryFn: () => gateway.get<DepartmentView[]>('/departments', { siteId }),
    enabled: can('referential:read') && Boolean(siteId),
    staleTime: REFERENTIAL_STALE,
  });
}

export function usePositions(departmentId: string | null | undefined) {
  const { gateway, can } = useAuth();
  return useQuery({
    queryKey: ['positions', departmentId],
    queryFn: () => gateway.get<PositionView[]>('/positions', { departmentId }),
    enabled: can('referential:read') && Boolean(departmentId),
    staleTime: REFERENTIAL_STALE,
  });
}

/** Active employees matching a few letters, for the manager picker. */
export function useEmployeeSearch(search: string, siteId?: string | null) {
  const { gateway } = useAuth();
  return useQuery({
    queryKey: ['employee-search', search, siteId],
    queryFn: () =>
      gateway.get<Paginated<EmployeeSummary>>('/employees', {
        search,
        siteId,
        status: 'ACTIVE',
        pageSize: 20,
      }),
    enabled: search.trim().length >= 2,
    staleTime: 30_000,
  });
}

export function fullName(e: { lastName: string; firstNames: string }): string {
  return `${e.lastName.toUpperCase()} ${e.firstNames}`;
}
