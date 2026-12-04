export type ServiceState = 'ok' | 'error' | 'not_configured' | 'unreachable';

export interface SystemStatus {
  api: 'ok' | 'unreachable';
  database: ServiceState;
  checkedAt: string;
}

/**
 * Reads API readiness. Never throws: an unreachable API is a status to display, not a
 * page crash.
 */
export async function getSystemStatus(
  apiBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2000,
): Promise<SystemStatus> {
  const checkedAt = new Date().toISOString();
  try {
    const res = await fetchImpl(`${apiBaseUrl.replace(/\/$/, '')}/health/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = (await res.json()) as { checks?: { database?: string } };
    const db = body.checks?.database;
    const database: ServiceState =
      db === 'ok' || db === 'error' || db === 'not_configured' ? db : 'error';
    return { api: 'ok', database, checkedAt };
  } catch {
    return { api: 'unreachable', database: 'unreachable', checkedAt };
  }
}
