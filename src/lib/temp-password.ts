import { randomInt } from "node:crypto";

/**
 * Temporary passwords: an admin creates an account (or resets one) and passes the password on
 * themselves, so nobody needs a working email connection to join. The hub then stays closed to
 * that person until they choose their own.
 *
 * The mark lives in Supabase's app_metadata, which only the server's own key can write: a person
 * can change their user_metadata, but not this.
 */
export const TEMP_PASSWORD_FLAG = "must_change_password";

export function mustChangePassword(user: { app_metadata?: Record<string, unknown> }) {
  return user.app_metadata?.[TEMP_PASSWORD_FLAG] === true;
}

// No 0/O, 1/I/L: these get read aloud and typed by hand.
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** Such as "Savi-7KQM-4TXP-9HBD": easy to type, with about 59 bits of randomness. */
export function newTemporaryPassword() {
  const group = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  return `Savi-${group()}-${group()}-${group()}`;
}
