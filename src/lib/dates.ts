/**
 * The named day and time formats every part and tool uses, in one place: a time (seconds since the epoch) said in the
 * run's zone (`zone.ts`), or in a given zone.
 */
import { z } from "zod";
import { calendarOf } from "./zone.ts";

// The one set of day and month names every format uses: our own, not the runtime's locale data (`Intl`), so the
// text cannot change with the runtime (CLDR has changed short month names before, and en-GB puts a comma after the
// weekday).
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const two = (n: number): string => String(n).padStart(2, "0");

// Each format reads the time in the run's zone (`zone.ts`), or in `zone` where one is given (a tool's page, in the zone
// the run recorded).

/** A time (seconds since the epoch) as its day in full: "Wednesday 28 October 2026". */
export function longDate(seconds: number, zone?: string): string {
  const { weekday, day, month, year } = calendarOf(seconds, zone);
  return `${WEEKDAYS[weekday]} ${day} ${MONTHS[month - 1]} ${year}`;
}

/** A time (seconds since the epoch) as its day: "3 Sep 2026". */
export function shortDate(seconds: number, zone?: string): string {
  const { day, month, year } = calendarOf(seconds, zone);
  return `${day} ${SHORT_MONTHS[month - 1]} ${year}`;
}

/** A time (seconds since the epoch) as its day with its weekday: "Wed 6 Jan 2027". */
export function shortDay(seconds: number, zone?: string): string {
  const { weekday } = calendarOf(seconds, zone);
  return `${SHORT_WEEKDAYS[weekday]} ${shortDate(seconds, zone)}`;
}

/** A time (seconds since the epoch) as "09:05", on the 24-hour clock. */
export function clockTime(seconds: number, zone?: string): string {
  const { hours, minutes } = calendarOf(seconds, zone);
  return `${two(hours)}:${two(minutes)}`;
}

/** A time (seconds since the epoch) as "09:05:07", on the 24-hour clock, to the second. */
export function clockSeconds(seconds: number, zone?: string): string {
  return `${clockTime(seconds, zone)}:${two(calendarOf(seconds, zone).seconds)}`;
}

/**
 * A time (seconds since the epoch) as its day and time: "Mon 26 Oct 2026, 12:00". The one format for a
 * day with its time, everywhere.
 */
export function dayTime(seconds: number, zone?: string): string {
  return `${shortDay(seconds, zone)}, ${clockTime(seconds, zone)}`;
}

/** A time (seconds since the epoch) as its day and time to the second: "Mon 26 Oct 2026, 12:00:07". */
export function dayTimeToSecond(seconds: number, zone?: string): string {
  return `${shortDay(seconds, zone)}, ${clockSeconds(seconds, zone)}`;
}

// -- times as instants ------------------------------------------------------------------------------------------------
// The store and the records keep a time as seconds since the epoch; a context keeps it as a `Temporal.Instant`.
// These are the only places one becomes the other, and an instant becomes words.

/** A time kept as seconds since the epoch, as an instant. */
export function instantOf(seconds: number): Temporal.Instant {
  return Temporal.Instant.fromEpochMilliseconds(Math.round(seconds * 1000));
}

/** A time as the store and the records hold it (seconds since the epoch), read as an instant by a schema. */
export const InstantSchema = z.number().transform(instantOf);

/** Now by the machine's clock, in seconds since the epoch: the form every record and the store keep a time in. */
export const machineNow = (): number => Date.now() / 1000;

/** An instant as seconds since the epoch. */
export function secondsOf(at: Temporal.Instant): number {
  return at.epochMilliseconds / 1000;
}

/** An instant as its day and time to the second: "Mon 26 Oct 2026, 12:00:07". */
export function timeInWords(at: Temporal.Instant, zone?: string): string {
  return dayTimeToSecond(secondsOf(at), zone);
}

/** An instant as its day and time to the minute: "Mon 26 Oct 2026, 12:00". */
export function timeToTheMinute(at: Temporal.Instant, zone?: string): string {
  return dayTime(secondsOf(at), zone);
}
