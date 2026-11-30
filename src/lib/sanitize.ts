/**
 * Input & output sanitization helpers for email templates, headers, logs, and spreadsheets.
 */

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ALL_LINE_CONTROL_RE = /[\r\n\u0000-\u001F\u007F]+/g;
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Strip ASCII control characters (keeping newlines by default for message bodies).
 */
export function stripControlChars(input: string, opts?: { singleLine?: boolean }): string {
  if (opts?.singleLine) {
    return input.replace(ALL_LINE_CONTROL_RE, " ").replace(/\s+/g, " ").trim();
  }
  return input.replace(CONTROL_CHARS_RE, "").replace(/\r\n?/g, "\n").trim();
}

/** Escape HTML special characters before interpolating into HTML email markup. */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Prevent SMTP / Resend header injection by stripping CR/LF and control characters. */
export function sanitizeHeader(input: string): string {
  return input.replace(ALL_LINE_CONTROL_RE, " ").trim();
}

/**
 * Neutralize CSV / Excel / Google Sheets formula injection (CWE-1236)
 * when writing user-controlled strings into spreadsheet cells.
 */
export function neutralizeFormulaCell(input: string): string {
  const clean = stripControlChars(input);
  if (!clean) return "";
  return FORMULA_PREFIX_RE.test(input) || FORMULA_PREFIX_RE.test(clean) ? `'${clean}` : clean;
}

/** Mask an email address for non-PII operational logging (e.g., `a***@domain.com`). */
export function maskEmail(email: string | null | undefined): string {
  if (!email || !email.includes("@")) return "[redacted-email]";
  const [local, domain] = email.split("@");
  const prefix = local ? `${local[0]}***` : "***";
  return `${prefix}@${domain}`;
}

/** Mask a phone number for non-PII operational logging (keeps last 4 digits only). */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "[redacted-phone]";
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `***${digits.slice(-4)}`;
}
