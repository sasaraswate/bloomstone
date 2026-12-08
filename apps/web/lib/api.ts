/** Browser-side API client for the same-origin /api/v1 proxy. */
export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }

  /** Field → message map from VALIDATION_FAILED details. */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    return Object.fromEntries(
      (this.details as { path?: string; message?: string }[])
        .filter((d) => d.path)
        .map((d) => [d.path!, d.message ?? 'Invalid value']),
    );
  }
}

/**
 * The API refused because another site's imported calendar (iCal) shows the nights as taken.
 * The user can check that site and repeat the request with `acceptExternalOverlap: true`.
 */
export function isExternalBlockConflict(e: unknown): e is ApiClientError {
  return (
    e instanceof ApiClientError &&
    e.status === 409 &&
    (e.details as { reason?: unknown } | undefined)?.reason === 'external_block'
  );
}

export async function api<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string; details?: unknown };
  };
  if (!res.ok) {
    throw new ApiClientError(
      res.status,
      data.error?.code ?? 'UNKNOWN',
      data.error?.message ?? 'Something went wrong. Please try again.',
      data.error?.details,
    );
  }
  return data as T;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiClientError) return e.message;
  return 'Could not reach the server. Check your connection and try again.';
}
