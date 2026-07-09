// A domain error that maps cleanly onto the @meridian/shared `apiError` envelope.
// `details` is for server-side logging ONLY — it is never placed in the response
// body, because the wire contract is exactly { error: { code, message, requestId? } }.
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}
