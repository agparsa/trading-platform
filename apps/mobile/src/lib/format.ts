/**
 * A decimal string with its whole part grouped in threes: "100000.00" →
 * "100,000.00". Done on the string, never through a float, so the figure
 * shown is exactly the server's.
 */
export function groupDigits(value: string): string {
  // A unit or a percent after the figure ("45831.10 USD", "7272.68%") is kept
  // as it is; only the number in front is grouped.
  const match = /^(-?)(\d+)(\.\d+)?(%|\s+[A-Za-z]{3})?$/.exec(value.trim());
  if (match === null) return value;
  const [, sign = '', whole = '', fraction = '', unit = ''] = match;
  return `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${fraction}${unit}`;
}
