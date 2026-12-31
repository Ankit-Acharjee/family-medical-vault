import { Catch, HttpException } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import type { RequestContext } from './request-context.js';
import { errorKind } from './error-kind.js';

const errors: Record<number, [string, string]> = {
  400: ['BAD_REQUEST', 'The request is invalid.'],
  401: ['UNAUTHORIZED', 'Authentication is required.'],
  403: ['FORBIDDEN', 'This operation is not permitted.'],
  404: ['NOT_FOUND', 'The requested resource is unavailable.'],
  409: ['CONFLICT', 'The request conflicts with the current state.'],
  413: ['PAYLOAD_TOO_LARGE', 'The request is too large.'],
  415: ['UNSUPPORTED_MEDIA_TYPE', 'The request format is unsupported.'],
  429: ['TOO_MANY_REQUESTS', 'Too many requests. Try again later.'],
};

const forbiddenCodes: Record<string, [string, string]> = {
  REAUTH_REQUIRED: ['REAUTH_REQUIRED', 'Confirm it is you to continue.'],
  REAUTH_FAILED: ['REAUTH_FAILED', 'That confirmation did not work.'],
};
function allowedCode(exception: unknown, status: number) {
  if (status !== 403 || !(exception instanceof HttpException)) return;
  const body = exception.getResponse() as { code?: unknown } | string | null;
  return typeof body === 'object' &&
    body !== null &&
    typeof body.code === 'string' &&
    Object.hasOwn(forbiddenCodes, body.code)
    ? forbiddenCodes[body.code]
    : undefined;
}

@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<RequestContext>();
    const response = context.getResponse<Response>();
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500) {
      const cause = (exception as { cause?: unknown } | null)?.cause;
      request.errorKind =
        cause === undefined
          ? errorKind(exception)
          : `${errorKind(exception)}<${errorKind(cause)}`;
    }
    const [code, message] =
      allowedCode(exception, status) ??
      errors[status] ??
      (status >= 500
        ? ['INTERNAL_ERROR', 'The request could not be completed.']
        : ['REQUEST_FAILED', 'The request could not be accepted.']);
    response
      .status(status)
      .json({ error: { code, message }, requestId: request.requestId });
  }
}
