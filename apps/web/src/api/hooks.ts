import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthProvider';

export interface SiteView {
  id: string;
  code: string;
  name: string;
  offlineEnabled: boolean;
}

/** Sites visible to the current user (already filtered by the API). */
export function useSites() {
  const { gateway, can } = useAuth();
  return useQuery({
    queryKey: ['sites'],
    queryFn: () => gateway.get<SiteView[]>('/sites'),
    enabled: can('site:read'),
    staleTime: 5 * 60_000,
  });
}
