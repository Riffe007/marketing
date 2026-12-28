/** A failure an AI provider reported part-way through an answer, with its code kept. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly code?: string | null,
    readonly status?: number,
  ) {
    super(message);
  }
}

const NO_CREDIT = /credit_balance_exhausted|insufficient_quota|billing_hard_limit|credit balance is too low/i;
const SPEND_LIMIT = /(spend|usage)_limit_exceeded/i;

/**
 * Why the AI provider refused, in words the person can act on; null when the error did not come
 * from a provider. `detail` adds the provider's own words, for admins only.
 */
export function aiProblem(error: unknown, detail = false): string | null {
  if (!(error instanceof Error)) return null;
  const e = error as Error & { status?: number; code?: string | null; type?: string | null; error?: { type?: string; error?: { type?: string } } };
  const connection = /^API(Connection|ConnectionTimeout)Error$/.test(e.constructor.name) || /^(Connection error|Request timed out)/.test(e.message);
  if (typeof e.status !== "number" && !(e instanceof ProviderError) && !connection) return null;
  if (connection) return "The AI service could not be reached in time. Try again in a moment.";

  const words = [e.code, e.type, e.error?.type, e.error?.error?.type, e.message].filter(Boolean).join(" ");
  // The provider's message for a bad key repeats part of the key, so it is never shown.
  if (e.status === 401 && /expired/i.test(words)) return "The saved AI key has expired. An admin can create a new one with the provider and save it under AI models.";
  if (e.status === 401) return "The AI provider did not accept the saved key. An admin can save a new one under AI models.";
  if (NO_CREDIT.test(words)) {
    return "The AI account has no credit left. An admin needs to add credit on the provider's billing page. A ChatGPT subscription does not cover this.";
  }
  if (SPEND_LIMIT.test(words)) return "The AI account has reached its spending limit. An admin can raise it on the provider's limits page.";
  const said = detail ? ` The provider said: ${e.message.slice(0, 400)}` : "";
  if (/model_not_found/.test(words) || e.status === 404) return `The AI account cannot use this model. An admin can choose another under AI models.${said}`;
  if (e.status === 403) return `The AI account is not allowed to do this. An admin can check the key's permissions with the provider.${said}`;
  if (e.status === 429) return "The AI provider is limiting how fast requests can be sent. Wait a minute, then try again.";
  if ((e.status ?? 0) >= 500) return "The AI provider is having trouble. Try again in a few minutes.";
  return `The AI provider could not complete this request. An admin can try it to see the reason.${said}`;
}
