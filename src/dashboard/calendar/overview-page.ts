// Overview page builder (hero + this week + full month) with display-only deduplication. Pure: no I/O, no clock,
// no writes — the caller passes the stored items, events, categories, today and the current wall-clock time, and
// gets back the arranged, deduplicated shape the Overview UI renders. Nothing here changes a stored item or event;
// duplicates are collapsed for display only and counted so no copy is hidden silently. See docs/design/calendar-v2.md.
import { addDays, firstOfMonth, mondayOf, monthOf, type IsoDate, type IsoMonth } from "../shared/dates.js";
import type { EventsDocument } from "./events.js";
import type { Item } from "./model.js";
import { eventsForRange, itemsForRange, type DisplayEvent, type DisplayItem } from "./views.js";

/** Deadline = an app task, Event = an app reminder or a (non-holiday) Google event, Holiday = a read-only event. */
export type EntryKind = "deadline" | "event" | "holiday";

/** One row in the Overview after deduplication. `count` > 1 means that many source copies collapsed into it. */
export interface OverviewEntry {
  title: string;
  kind: EntryKind;
  date: IsoDate;
  /** HH:MM for timed entries; null when all-day. */
  time: string | null;
  allDay: boolean;
  /** The app category (deadlines/events); null for Google events and holidays. Drives the legend colour. */
  categoryId: string | null;
  holiday: boolean;
  done: boolean;
  count: number;
}

export interface OverviewDay { date: IsoDate; entries: OverviewEntry[]; }
export interface OverviewWeek { start: IsoDate; end: IsoDate; days: OverviewDay[]; }
export interface OverviewMonthCell {
  date: IsoDate;
  day: number;
  /** False for the padding days from the previous/next month (shown dimmed). */
  inMonth: boolean;
  today: boolean;
  entries: OverviewEntry[];
  /** Deduplicated count of entries on this day (so the UI can show "+N more" past the first three). */
  total: number;
}
export interface OverviewMonth { month: IsoMonth; cells: OverviewMonthCell[]; }
export interface OverviewHero {
  date: IsoDate;
  /** The first timed entry after now, else the first all-day entry; null when the day is empty. */
  next: OverviewEntry | null;
  /** Deduplicated number of entries today. */
  count: number;
}
export interface OverviewLegendCategory { id: string; name: string; colour: string | null; }
export interface OverviewPage {
  date: IsoDate;
  hero: OverviewHero;
  week: OverviewWeek;
  month: OverviewMonth;
  categories: OverviewLegendCategory[];
}

/** Case- and whitespace-insensitive title, for grouping duplicates. */
function normaliseTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

function itemEntry(item: DisplayItem): OverviewEntry {
  return {
    title: item.title, kind: item.kind === "task" ? "deadline" : "event", date: item.date,
    time: item.allDay ? null : item.time, allDay: item.allDay, categoryId: item.categoryId,
    holiday: false, done: item.status === "done", count: 1
  };
}

function eventEntry(event: DisplayEvent): OverviewEntry {
  const holiday = event.dimmed; // read-only calendars (subscribed / holiday feeds) are the holiday rows
  return {
    title: event.title, kind: holiday ? "holiday" : "event", date: event.date,
    time: event.allDay ? null : event.time, allDay: event.allDay, categoryId: null,
    holiday, done: false, count: 1
  };
}

/** All-day first, then timed by time, then by title — the order the week rows and month cells show. */
function compareEntries(a: OverviewEntry, b: OverviewEntry): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  const byTime = (a.time ?? "").localeCompare(b.time ?? "");
  return byTime !== 0 ? byTime : a.title.localeCompare(b.title);
}

/**
 * Collapse entries with the same title (case/space-insensitive), kind, date and time (or both all-day) into one
 * row, counting the copies. Holidays of the same name and date from different calendars collapse the same way.
 * The inputs are never mutated: each surviving row is a fresh object.
 */
export function dedupeEntries(entries: OverviewEntry[]): OverviewEntry[] {
  const groups = new Map<string, OverviewEntry>();
  for (const entry of entries) {
    const key = [normaliseTitle(entry.title), entry.kind, entry.date, entry.allDay ? "all-day" : entry.time ?? ""].join("|");
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, { ...entry });
  }
  return [...groups.values()].sort(compareEntries);
}

function range(start: IsoDate, length: number): IsoDate[] {
  return Array.from({ length }, (_, index) => addDays(start, index));
}

function dayEntries(date: IsoDate, items: DisplayItem[], events: DisplayEvent[]): OverviewEntry[] {
  const raw = [
    ...items.filter((item) => item.date === date).map(itemEntry),
    // All-day events can span several days; a timed event sits on its own date.
    ...events.filter((event) => (event.allDay ? date >= event.date && date <= (event.endDate ?? event.date) : event.date === date)).map(eventEntry)
  ];
  return dedupeEntries(raw);
}

/** The hero's "next": the first timed entry strictly after `nowTime`, else the first all-day entry, else null. */
function heroNext(entries: OverviewEntry[], nowTime: string): OverviewEntry | null {
  const timedAfterNow = entries.find((entry) => !entry.allDay && entry.time !== null && entry.time > nowTime);
  if (timedAfterNow) return timedAfterNow;
  return entries.find((entry) => entry.allDay) ?? null;
}

export interface OverviewInput {
  date: IsoDate;
  today: IsoDate;
  /** Current wall-clock "HH:MM"; the hero's next item is the first timed entry after it. */
  nowTime: string;
  items: Item[];
  events: EventsDocument;
  categories: { id: string; name: string; colour: string | null }[];
  ownedEventIds?: Set<string>;
}

export function buildOverviewPage(input: OverviewInput): OverviewPage {
  const owned = input.ownedEventIds ?? new Set<string>();
  const month = monthOf(input.date);

  // This week: Monday–Sunday of the week containing `date`.
  const weekDates = range(mondayOf(input.date), 7);
  const weekItems = itemsForRange(input.items, weekDates[0]!, weekDates[6]!, input.today);
  const weekEvents = eventsForRange(input.events, weekDates[0]!, weekDates[6]!, owned);
  const week: OverviewWeek = {
    start: weekDates[0]!, end: weekDates[6]!,
    days: weekDates.map((date) => ({ date, entries: dayEntries(date, weekItems, weekEvents) }))
  };

  // This month: always six weeks (42 cells), Monday first, starting on the Monday on/before the 1st.
  const gridDates = range(mondayOf(firstOfMonth(month)), 42);
  const monthItems = itemsForRange(input.items, gridDates[0]!, gridDates[41]!, input.today);
  const monthEvents = eventsForRange(input.events, gridDates[0]!, gridDates[41]!, owned);
  const month_: OverviewMonth = {
    month,
    cells: gridDates.map((date) => {
      const entries = dayEntries(date, monthItems, monthEvents);
      return { date, day: Number(date.slice(8)), inMonth: monthOf(date) === month, today: date === input.today, entries, total: entries.length };
    })
  };

  // Hero: built from today's own entries so its count and next item use the deduplicated rows.
  const todayItems = itemsForRange(input.items, input.today, input.today, input.today);
  const todayEvents = eventsForRange(input.events, input.today, input.today, owned);
  const todayEntries = dayEntries(input.today, todayItems, todayEvents);

  return {
    date: input.date,
    hero: { date: input.today, next: heroNext(todayEntries, input.nowTime), count: todayEntries.length },
    week,
    month: month_,
    categories: input.categories.map((category) => ({ id: category.id, name: category.name, colour: category.colour }))
  };
}
