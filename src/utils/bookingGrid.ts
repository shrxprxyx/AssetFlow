/**
 * Rows for the booking day view. A booking is placed by when it really starts
 * and ends, not by whole hours, so partial hours, several bookings in one hour,
 * bookings outside office hours and bookings across midnight all show up.
 */

export type Slot = { startTime: string; endTime: string };

const DEFAULT_FIRST_HOUR = 9;
const DEFAULT_LAST_HOUR = 17;

/** Local midnight at the start of `date` (YYYY-MM-DD) and of the next day. */
export function dayBounds(date: string) {
  const start = new Date(`${date}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

/** True if the booking takes any part of the hour starting at `hour` on `date`. */
export function overlapsHour(b: Slot, date: string, hour: number): boolean {
  const from = new Date(`${date}T${String(hour).padStart(2, "0")}:00:00`);
  const to = new Date(from.getTime() + 3_600_000);
  return new Date(b.startTime) < to && new Date(b.endTime) > from;
}

/** The first hour of `date` in which the booking appears (0 if it began on an earlier day). */
export function firstHourOf(b: Slot, date: string): number {
  const { start } = dayBounds(date);
  const s = new Date(b.startTime);
  return s <= start ? 0 : s.getHours();
}

/**
 * 09:00 to 17:00 by default, widened to cover any booking that day that falls
 * outside those hours, so nothing is hidden.
 */
export function visibleHours(bookings: Slot[], date: string): number[] {
  const { start, end: nextDay } = dayBounds(date);
  let first = DEFAULT_FIRST_HOUR;
  let last = DEFAULT_LAST_HOUR;
  for (const b of bookings) {
    const s = new Date(b.startTime);
    const e = new Date(b.endTime);
    if (e <= start || s >= nextDay) continue;
    first = Math.min(first, firstHourOf(b, date));
    last = Math.max(last, e >= nextDay ? 23 : new Date(e.getTime() - 1).getHours());
  }
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** Whether the booking starts and ends on `date`, so a times-only edit keeps it on that day. */
export function staysWithinDay(b: Slot, date: string): boolean {
  const { start, end } = dayBounds(date);
  return new Date(b.startTime) >= start && new Date(b.endTime) <= end;
}
