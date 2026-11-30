/** Error returned by the API: `messageKey` is an i18n key the interface can translate. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly messageKey: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
  }

  static network(): ApiError {
    return new ApiError(0, 'NETWORK', 'errors.network');
  }
}

export function toApiError(status: number, body: unknown): ApiError {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const code = typeof b.code === 'string' ? b.code : 'ERROR';
  const message =
    typeof b.message === 'string' && b.message.includes('.') ? b.message : 'errors.unexpected';
  return new ApiError(status, code, message, b);
}

/** i18n key to show for any error thrown by the gateway. */
export function errorKey(error: unknown): string {
  return error instanceof ApiError ? error.messageKey : 'errors.unexpected';
}
