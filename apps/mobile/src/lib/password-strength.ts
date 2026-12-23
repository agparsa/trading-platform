/** The server's rule for a new password; it is what decides. */
export const PASSWORD_MIN = 12;

/**
 * How strong a new password looks, 0–4, for the bar under the field.
 *
 * Guidance only: the server's rule (at least 12 characters) is what decides,
 * and the form still refuses anything shorter. Length counts most; mixing
 * cases, digits and symbols adds the rest. A password below the minimum never
 * scores above 1, whatever it contains.
 */
export function passwordStrength(password: string): 0 | 1 | 2 | 3 | 4 {
  if (password.length === 0) return 0;
  if (password.length < PASSWORD_MIN) return 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) =>
    kind.test(password),
  ).length;
  let score = 2;
  if (password.length >= 16) score += 1;
  if (kinds >= 3) score += 1;
  return Math.min(score, 4) as 0 | 1 | 2 | 3 | 4;
}
