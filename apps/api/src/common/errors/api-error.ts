/**
 * Every API error response has the same shape:
 *
 *   { "error": { "code": "VALIDATION_FAILED", "message": "…", "details": …, "requestId": "…" } }
 *
 * `code` is stable and machine-readable; `message` is safe to show to users; `details` is
 * optional structured data (e.g. validation issues). Internal errors never expose stack
 * traces, SQL or secrets. Documented in docs/DECISIONS.md.
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: 400,
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  // The workspace's subscription has lapsed: it is read-only until billing is fixed.
  SUBSCRIPTION_INACTIVE: 402,
  FORBIDDEN: 403,
  // The plan's property, unit or user limit is reached (details: limit, max, plan).
  PLAN_LIMIT_REACHED: 403,
  // The feature is not included in the workspace's plan (details: feature).
  FEATURE_NOT_IN_PLAN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export class ApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = ERROR_CODES[code];
  }
}
