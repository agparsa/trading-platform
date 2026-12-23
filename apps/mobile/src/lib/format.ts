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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (value: number) => String(value).padStart(2, '0');

/**
 * "2 Dec 2026", in the phone's own time zone. One spelling for every date in
 * the app: `toLocaleString` gave "12/2/2026" on an English phone, which half
 * the world reads as the 12th of February.
 */
export function shortDay(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '—';
  return `${at.getDate()} ${MONTHS[at.getMonth()] ?? ''} ${at.getFullYear()}`;
}

/**
 * "2 Dec 2026, 14:05", in the phone's own time zone, 24-hour. With
 * `seconds`, "14:05:09": a trade's open and close are read to the second.
 */
export function shortMoment(iso: string, seconds = false): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '—';
  const time = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  return `${shortDay(iso)}, ${seconds ? `${time}:${pad(at.getSeconds())}` : time}`;
}

/** "23 Dec, 14:05", for a list of recent things; with the year once it is another one. */
export function briefMoment(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '—';
  const day = at.getFullYear() === now.getFullYear() ? shortDay(iso).slice(0, -5) : shortDay(iso);
  return `${day}, ${clockTime(iso)}`;
}

/** "14:05" or, with `seconds`, "14:05:09": 24-hour, the phone's time zone. */
export function clockTime(at: string | number, seconds = false): string {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return '—';
  const time = `${pad(when.getHours())}:${pad(when.getMinutes())}`;
  return seconds ? `${time}:${pad(when.getSeconds())}` : time;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A trading day's heading from its "2026-12-02": "Wed 2 Dec". */
export function dayHeading(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return day;
  const at = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return `${WEEKDAYS[at.getDay()] ?? ''} ${at.getDate()} ${MONTHS[at.getMonth()] ?? ''}`;
}
