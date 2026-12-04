/**
 * Display helpers. Money is stored as exact decimals on the server; these only
 * format values for display and must never be used for arithmetic.
 */
export function formatInr(amount: string, locale = 'en-IN'): string {
  if (!/^-?\d+(\.\d{1,2})?$/.test(amount)) {
    throw new Error(`Invalid decimal amount: ${amount}`);
  }
  // Intl accepts decimal strings exactly (no float rounding) in modern runtimes.
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'INR' }).format(
    amount as unknown as number,
  );
}

/** Calendar date for display, e.g. "4 Dec 2026", in the given IANA time zone. */
export function formatDate(iso: string, timeZone = 'Asia/Kolkata', locale = 'en-IN'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(d);
}
