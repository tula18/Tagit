/**
 * Staging only (src/staging/** is swapped for a throwing stub in beta/prod bundles). Reads the server's
 * /service-status report, which says whether the signed-in account is on the staging tester pass.
 * Shared by the scan screen's ∞ badge and the Staging tools sheet (same query key → one request).
 */
import { useQuery } from '@tanstack/react-query';

import { getSupabase } from '@/lib/supabase';

export interface ServiceStatus {
  app_env: string;
  services: { live: string[]; skipped: string[] } | null;
  /** Signed-in account is on the staging tester pass (unlimited scans / Price Checks). */
  tester?: boolean;
}

export const SERVICE_STATUS_KEY = ['staging-service-status'] as const;

export async function fetchServiceStatus(): Promise<ServiceStatus | null> {
  const { data, error } = await getSupabase().functions.invoke<ServiceStatus>('service-status', { method: 'GET' });
  if (error) throw error;
  return data;
}

export function useServiceStatus(enabled = true) {
  return useQuery({ queryKey: SERVICE_STATUS_KEY, queryFn: fetchServiceStatus, enabled, staleTime: 60_000 });
}

export function useTesterPass(): boolean {
  return useServiceStatus().data?.tester === true;
}
