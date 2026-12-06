import { describe, it, expect } from "vitest";
import { firstHourOf, overlapsHour, staysWithinDay, visibleHours } from "@/utils/bookingGrid";

const DAY = "2030-01-15";
// Local times, so the tests mean the same thing in any timezone.
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00`).toISOString();
const slot = (from: string, to: string, day = DAY, toDay = day) => ({ startTime: at(day, from), endTime: at(toDay, to) });

describe("booking day grid", () => {
  it("a booking of 10:00-11:30 covers the 10 and 11 rows, not 12", () => {
    const b = slot("10:00", "11:30");
    expect([9, 10, 11, 12].map((h) => overlapsHour(b, DAY, h))).toEqual([false, true, true, false]);
  });

  it("a booking that ends exactly on the hour does not spill into the next row", () => {
    const b = slot("09:00", "10:00");
    expect(overlapsHour(b, DAY, 9)).toBe(true);
    expect(overlapsHour(b, DAY, 10)).toBe(false);
  });

  it("two bookings in one hour both appear in that row", () => {
    const a = slot("10:00", "10:30");
    const b = slot("10:30", "11:00");
    expect([a, b].filter((x) => overlapsHour(x, DAY, 10))).toHaveLength(2);
  });

  it("shows 09:00-17:00 by default", () => {
    expect(visibleHours([], DAY)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
  });

  it("widens the grid to cover bookings outside office hours", () => {
    const hours = visibleHours([slot("07:30", "08:15"), slot("19:00", "21:30")], DAY);
    expect(hours[0]).toBe(7);
    expect(hours[hours.length - 1]).toBe(21);
  });

  it("a booking that runs past midnight shows to the end of the day, and on the next day from 00:00", () => {
    const b = slot("22:00", "02:00", DAY, "2030-01-16");

    expect(visibleHours([b], DAY).at(-1)).toBe(23);
    expect(overlapsHour(b, DAY, 23)).toBe(true);
    expect(overlapsHour(b, "2030-01-16", 1)).toBe(true);
    expect(firstHourOf(b, "2030-01-16")).toBe(0);
    expect(firstHourOf(b, DAY)).toBe(22);
    expect(staysWithinDay(b, DAY)).toBe(false);
  });

  it("ignores a booking from a different day", () => {
    expect(visibleHours([slot("05:00", "06:00", "2030-01-16")], DAY)).toEqual(visibleHours([], DAY));
  });
});
