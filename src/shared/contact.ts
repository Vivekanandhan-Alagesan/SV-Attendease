export const OFFICIAL_EMAIL_DOMAIN = '@veltechmultitech.org';

/**
 * Normalizes a mobile number by stripping whitespace, hyphens, parentheses, and dots.
 */
export function normalizeMobileNumber(raw: string | null | undefined): string {
  return (raw || '').trim().replace(/[\s\-().]/g, '');
}

/**
 * Accepts standard mobile numbers (10 digits, or optional +country code with 7-15 digits total).
 */
export function isValidMobileNumber(raw: string | null | undefined): boolean {
  const cleaned = normalizeMobileNumber(raw);
  if (!cleaned) return false;
  return /^\+?\d{7,15}$/.test(cleaned);
}

/**
 * Extracts the local-part username before `@veltechmultitech.org` for prefix inputs.
 * If the user pastes a full official email, strips the domain cleanly.
 */
export function extractOfficialEmailPrefix(raw: string | null | undefined): string {
  const v = (raw || '').trim().toLowerCase();
  if (!v) return '';
  if (v.endsWith(OFFICIAL_EMAIL_DOMAIN)) {
    return v.slice(0, -OFFICIAL_EMAIL_DOMAIN.length);
  }
  return v.replace(/@.*/, '');
}

/**
 * Builds a canonical lowercase official email ending in `@veltechmultitech.org`.
 * Accepts either a local prefix (e.g. `ramesh.k`) or a full `@veltechmultitech.org` email.
 */
export function formatOfficialEmail(raw: string | null | undefined): string {
  const v = (raw || '').trim().toLowerCase();
  if (!v) return '';
  if (v.includes('@')) {
    return v;
  }
  return `${v}${OFFICIAL_EMAIL_DOMAIN}`;
}

export function isValidOfficialEmail(raw: string | null | undefined): boolean {
  const formatted = formatOfficialEmail(raw);
  if (!formatted) return false;
  if (!formatted.endsWith(OFFICIAL_EMAIL_DOMAIN)) return false;
  const local = formatted.slice(0, -OFFICIAL_EMAIL_DOMAIN.length);
  if (!local || local.length > 64) return false;
  return /^[a-z0-9._%+-]+$/.test(local) && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
}

export function isValidPersonalEmail(raw: string | null | undefined): boolean {
  const v = (raw || '').trim().toLowerCase();
  if (!v || v.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}
