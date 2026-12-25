/**
 * The time zone a run's days and times are said in, and a time read in it. The days and times a model is sent are the
 * person's, as the person would say them, so they are local; but local to the run, not to whichever machine the code
 * happens to run on. A run's zone is given by its config (`time_zone`) or, where none is given, is the machine's at the
 * run's start.
 *
 * Until one is set (`setTimeZone`), the zone is the machine's (the process's `TZ`, else the system's).
 */

/** The zone the process sets for the run: null until a runner sets one (the machine's is read instead). */
let runZone: string | null = null;

/** A zone name the runtime doesn't know. */
class TimeZoneError extends RangeError {}

/** The machine's zone as the runtime resolves it now: the process's `TZ` where set, else the system's. */
export function machineTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Whether `zone` names a time zone the runtime knows (an IANA name: "Europe/Lisbon", "Etc/UTC"). */
function isTimeZone(zone: string): boolean {
  if (zone.trim() === "") {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Sets the zone the run's days and times are said in, for the whole process, or back to the machine's with null; gives
 * the one it replaced (null: none was set), so a test can put it back. A run sets it once at its start, from its
 * config; nothing else should.
 */
export function setTimeZone(zone: string | null): string | null {
  if (zone !== null && !isTimeZone(zone)) {
    throw new TimeZoneError(
      `not a time zone the runtime knows (an IANA name, "Europe/Lisbon"): ${JSON.stringify(zone)}`,
    );
  }
  const was = runZone;
  runZone = zone;
  return was;
}

/** The zone the run's days and times are said in: the one set (`setTimeZone`), else the machine's. */
export function timeZone(): string {
  return runZone ?? machineTimeZone();
}

/** A time read on a calendar: its year, its month (1 to 12), its day of the month, its weekday (0 Sunday to 6
 * Saturday), and its time of day on the 24-hour clock. */
interface Calendar {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly hours: number;
  readonly minutes: number;
  readonly seconds: number;
}

/** One formatter a zone, kept: made once, read many times. */
const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterOf = (zone: string): Intl.DateTimeFormat => {
  const kept = formatters.get(zone);
  if (kept !== undefined) {
    return kept;
  }
  const made = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    era: "short",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  formatters.set(zone, made);
  return made;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * A time (seconds since the epoch) as it reads on a calendar in `zone` (the run's: `timeZone()`): the same fields
 * `Date`'s local getters give with the process in that zone, daylight saving included. A time that is no time (NaN, or
 * past what a `Date` holds) reads NaN in every field, as those getters do.
 */
export function calendarOf(seconds: number, zone: string = timeZone()): Calendar {
  const memo = `${zone}\n${seconds}`;
  const known = calendars.get(memo);
  if (known !== undefined) {
    return known;
  }
  const read = Object.freeze(readCalendar(seconds, zone));
  if (calendars.size >= CALENDARS_KEPT) {
    calendars.clear();
  }
  calendars.set(memo, read);
  return read;
}

/**
 * Each time read on a calendar, by its zone and the time: a reading is a pure function of the two (the zone's rules are
 * the runtime's, fixed for the process), so a zone set or changed (`setTimeZone`, the process's `TZ`) cannot make a kept
 * one wrong: it is keyed by the zone named, not the zone in force. Kept because the view says the same few days and times
 * many times over in a call, and reading them afresh each time is slow. At most `CALENDARS_KEPT`, then
 * emptied.
 */
const calendars = new Map<string, Calendar>();
const CALENDARS_KEPT = 4096;

/** A time read on a calendar in `zone`, as `calendarOf` gives it, read now. */
function readCalendar(seconds: number, zone: string): Calendar {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) {
    return {
      year: Number.NaN,
      month: Number.NaN,
      day: Number.NaN,
      weekday: Number.NaN,
      hours: Number.NaN,
      minutes: Number.NaN,
      seconds: Number.NaN,
    };
  }
  const parts = new Map(
    formatterOf(zone)
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const number = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.get(type));
  // a year before the common era counts down from 1 BC: as a Date's local getter gives it, 1 BC is 0, 2 BC is -1
  const yearOfEra = number("year");
  const year = parts.get("era") === "BC" ? 1 - yearOfEra : yearOfEra;
  return {
    year,
    month: number("month"),
    day: number("day"),
    weekday: WEEKDAYS.indexOf(parts.get("weekday") ?? ""),
    hours: number("hour"),
    minutes: number("minute"),
    seconds: number("second"),
  };
}
