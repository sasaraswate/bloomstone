/**
 * Exact decimal helpers for money and other fixed-point values. Values travel as strings
 * (never floats), see ADR 0004.
 */
const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

/** Parse a decimal string into an integer of `scale` fractional digits (e.g. paise). */
export function toScaled(value: string, scale = 2): bigint {
  if (!DECIMAL_RE.test(value)) throw new TypeError(`not a decimal: ${value}`);
  const negative = value.startsWith('-');
  const [whole, frac = ''] = value.replace('-', '').split('.');
  if (frac.length > scale && /[1-9]/.test(frac.slice(scale))) {
    throw new TypeError(`more than ${scale} decimal places: ${value}`);
  }
  const n = BigInt(whole! + frac.slice(0, scale).padEnd(scale, '0'));
  return negative ? -n : n;
}

/** Normalise a decimal string to exactly `scale` fractional digits: "3500" -> "3500.00". */
export function normalizeDecimal(value: string, scale = 2): string {
  const n = toScaled(value, scale);
  const negative = n < 0n;
  const digits = (negative ? -n : n).toString().padStart(scale + 1, '0');
  const out = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return negative ? `-${out}` : out;
}

export function compareDecimal(a: string, b: string, scale = 2): number {
  const x = toScaled(a, scale);
  const y = toScaled(b, scale);
  return x < y ? -1 : x > y ? 1 : 0;
}
