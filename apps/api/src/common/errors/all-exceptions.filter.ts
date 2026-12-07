import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { ZodError } from 'zod';
import { safeErrorForLog } from '../logging/logging.js';
import { ApiError, ERROR_CODES, type ErrorBody, type ErrorCode } from './api-error.js';

const STATUS_TO_CODE: Record<number, ErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',
};

const SAFE_MESSAGES: Partial<Record<ErrorCode, string>> = {
  UNAUTHENTICATED: 'Authentication required',
  FORBIDDEN: 'You do not have access to this resource',
  NOT_FOUND: 'Resource not found',
  INTERNAL_ERROR: 'An unexpected error occurred',
};

/** Converts any thrown value into the standard error body. */
export function toErrorBody(
  exception: unknown,
  requestId?: string,
): { status: number; body: ErrorBody } {
  let code: ErrorCode;
  let message: string;
  let details: unknown;

  if (exception instanceof ApiError) {
    ({ code, message, details } = exception);
  } else if (exception instanceof ZodError) {
    code = 'VALIDATION_FAILED';
    message = 'Request validation failed';
    details = exception.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  } else if (exception instanceof HttpException) {
    const status = exception.getStatus();
    code = STATUS_TO_CODE[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST');
    message =
      status >= 500 ? SAFE_MESSAGES.INTERNAL_ERROR! : (SAFE_MESSAGES[code] ?? exception.message);
  } else if (pgErrorCode(exception) === 'BSL01') {
    // Plan limit trigger (migration 0010).
    code = 'PLAN_LIMIT_REACHED';
    details = planLimitDetails(exception);
    message = planLimitMessage(details as PlanLimitDetails | undefined);
  } else if (pgErrorCode(exception) === '42501') {
    // Row-level security / privilege violation: never reveal whether the row exists.
    code = 'FORBIDDEN';
    message = SAFE_MESSAGES.FORBIDDEN!;
  } else {
    code = 'INTERNAL_ERROR';
    message = SAFE_MESSAGES.INTERNAL_ERROR!;
  }

  const body: ErrorBody = { error: { code, message } };
  if (details !== undefined) body.error.details = details;
  if (requestId) body.error.requestId = requestId;
  return { status: ERROR_CODES[code], body };
}

export interface PlanLimitDetails {
  limit: 'properties' | 'units' | 'users';
  max: number;
  plan: string;
}

function planLimitDetails(e: unknown): PlanLimitDetails | undefined {
  const candidate = ((e as { cause?: unknown })?.cause ?? e) as { detail?: unknown };
  try {
    const d = JSON.parse(String(candidate.detail)) as PlanLimitDetails;
    return ['properties', 'units', 'users'].includes(d.limit) ? d : undefined;
  } catch {
    return undefined;
  }
}

/** The user-facing message when `e` is a plan-limit error from the database, else undefined. */
export function planLimitError(e: unknown): string | undefined {
  return pgErrorCode(e) === 'BSL01' ? planLimitMessage(planLimitDetails(e)) : undefined;
}

export function planLimitMessage(d: PlanLimitDetails | undefined): string {
  if (!d) return 'Your plan limit is reached. Upgrade the plan to add more.';
  const what = { properties: 'properties', units: 'units', users: 'users' }[d.limit];
  const fix =
    d.limit === 'users'
      ? 'Upgrade the plan or remove a member first.'
      : `Upgrade the plan or archive ${d.limit === 'units' ? 'a unit' : 'a property'} first.`;
  return `Your ${d.plan} plan allows ${d.max} ${what}. ${fix}`;
}

/** SQLSTATE of a PostgreSQL error, whether thrown directly (pg) or wrapped by Drizzle in `cause`. */
function pgErrorCode(e: unknown): string | undefined {
  const candidate = (e as { cause?: unknown })?.cause ?? e;
  const code = (candidate as { code?: unknown })?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: PinoLogger) {
    this.logger.setContext(AllExceptionsFilter.name);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request & { id?: string }>();
    const res = ctx.getResponse<Response>();
    const requestId = typeof req.id === 'string' ? req.id : undefined;
    const { status, body } = toErrorBody(exception, requestId);

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        { error: safeErrorForLog(exception), code: body.error.code },
        'request failed',
      );
    } else {
      this.logger.debug({ code: body.error.code, status }, 'request rejected');
    }
    res.status(status).json(body);
  }
}
