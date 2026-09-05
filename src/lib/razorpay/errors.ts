/**
 * Typed error thrown by this Razorpay wrapper. Every call into the Razorpay
 * SDK is caught and re-thrown as a `RazorpayError` so callers never have to
 * deal with the SDK's raw (and loosely typed) exception shape.
 */
export class RazorpayError extends Error {
  /** Razorpay's machine-readable error code, e.g. "BAD_REQUEST_ERROR". */
  readonly code?: string;
  /** HTTP status code returned by the Razorpay API, if any. */
  readonly statusCode?: string | number;
  /** Which part of the system raised the error, per Razorpay's error schema. */
  readonly source?: string;
  /** The step in processing at which the error occurred. */
  readonly step?: string;
  /** Razorpay's stated reason for the error. */
  readonly reason?: string;
  /** The original error, preserved for debugging. */
  readonly cause?: unknown;

  constructor(
    message: string,
    options: {
      code?: string;
      statusCode?: string | number;
      source?: string;
      step?: string;
      reason?: string;
      cause?: unknown;
    } = {},
  ) {
    super(message);
    this.name = "RazorpayError";
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.source = options.source;
    this.step = options.step;
    this.reason = options.reason;
    this.cause = options.cause;

    // Preserve the original stack trace when running on V8 (Node.js).
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, RazorpayError);
    }
  }
}

/** Shape of the error object the Razorpay SDK rejects its promises with. */
interface RazorpaySdkError {
  statusCode?: string | number;
  error?: {
    code?: string;
    description?: string;
    field?: unknown;
    source?: string;
    step?: string;
    reason?: string;
    metadata?: Record<string, string>;
  };
}

function isRazorpaySdkError(err: unknown): err is RazorpaySdkError {
  return (
    typeof err === "object" &&
    err !== null &&
    "error" in err &&
    typeof (err as { error: unknown }).error === "object"
  );
}

/**
 * Normalizes any error thrown/rejected by the Razorpay SDK into a
 * `RazorpayError`. Safe to call with anything — unrecognized shapes fall
 * back to a generic message instead of throwing while handling an error.
 */
export function toRazorpayError(err: unknown, fallbackMessage: string): RazorpayError {
  if (err instanceof RazorpayError) {
    return err;
  }

  if (isRazorpaySdkError(err)) {
    const description = err.error?.description ?? fallbackMessage;
    return new RazorpayError(`Razorpay API error: ${description}`, {
      code: err.error?.code,
      statusCode: err.statusCode,
      source: err.error?.source,
      step: err.error?.step,
      reason: err.error?.reason,
      cause: err,
    });
  }

  if (err instanceof Error) {
    return new RazorpayError(`${fallbackMessage}: ${err.message}`, { cause: err });
  }

  return new RazorpayError(fallbackMessage, { cause: err });
}
