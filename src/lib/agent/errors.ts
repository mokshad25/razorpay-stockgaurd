/**
 * Typed error raised by the reorder agent when its model call fails
 * (network error, rate limit, Groq outage). `runAgentCycle` /
 * `runRetryCycle` catch the raw SDK exception and re-throw this instead, so
 * the API route can distinguish "the agent is unavailable" from a genuine
 * server bug and respond with a clean 503 rather than a raw 500.
 */
export class AgentError extends Error {
  /** The original error, preserved for debugging. */
  readonly cause?: unknown;

  constructor(message: string, options: { cause?: unknown } = {}) {
    super(message);
    this.name = "AgentError";
    this.cause = options.cause;

    // Preserve the original stack trace when running on V8 (Node.js).
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, AgentError);
    }
  }
}
