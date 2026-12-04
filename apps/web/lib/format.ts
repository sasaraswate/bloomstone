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
