import assert from "node:assert/strict";
import test from "node:test";
import type { Item } from "../src/dashboard/calendar/model.js";
import type { EventsDocument, StoredEvent } from "../src/dashboard/calendar/events.js";
import { buildOverviewPage } from "../src/dashboard/calendar/overview-page.js";

const TODAY = "2026-12-15"; // a Tuesday
const CATEGORIES = [{ id: "study", name: "Study", colour: "9" }, { id: "work", name: "Work", colour: "7" }];

function item(over: Partial<Item> & Pick<Item, "kind" | "title" | "date">): Item {
  return {
    id: over.id ?? `${over.kind}-${over.title}-${over.date}-${over.time ?? "allday"}`, kind: over.kind, title: over.title,
    categoryId: over.categoryId ?? null, subcategoryId: null, allDay: over.allDay ?? true, date: over.date, time: over.time ?? null,
    timeZone: "Europe/Ljubljana", dueDate: over.dueDate ?? null, plannedDate: over.plannedDate ?? null,
    priority: over.priority ?? "normal", status: over.status ?? "open", recurrence: over.recurrence ?? null,
    leadTimes: null, snoozedUntil: null, created: "2026-01-01T00:00:00Z", updated: "2026-01-01T00:00:00Z"
  };
}

function holiday(calendarId: string, eventId: string, title: string, date: string): StoredEvent {
  return { calendarId, eventId, title, allDay: true, start: null, end: null, date, time: null, endTime: null, endDate: date, timeZone: "Europe/Ljubljana", status: "confirmed", colour: null, appOwned: false };
}

function eventsDoc(events: StoredEvent[] = []): EventsDocument {
  return {
    schemaVersion: 1,
    calendars: [
      { id: "mine", name: "Mine", colour: null, readOnly: false, syncToken: null },
      { id: "mk", name: "Macedonian holidays", colour: null, readOnly: true, syncToken: null },
      { id: "si", name: "Slovenian holidays", colour: null, readOnly: true, syncToken: null }
    ],
    events, prefs: {}, writeCalendarId: null, lastSync: null
  };
}

function build(items: Item[], events: EventsDocument, nowTime = "12:00") {
  return buildOverviewPage({ date: TODAY, today: TODAY, nowTime, items, events, categories: CATEGORIES });
}

function todayCell(page: ReturnType<typeof build>) {
  return page.month.cells.find((cell) => cell.date === TODAY)!;
}

test("two identical items on the same day collapse into one row marked ×2", () => {
  const items = [
    item({ kind: "task", title: "Homework", date: TODAY, allDay: false, time: "10:00", categoryId: "study" }),
    item({ kind: "task", title: "  homework ", date: TODAY, allDay: false, time: "10:00", categoryId: "study" }) // same title ignoring case/spaces
  ];
  const cell = todayCell(build(items, eventsDoc()));
  const rows = cell.entries.filter((entry) => entry.title.trim().toLowerCase() === "homework");
  assert.equal(rows.length, 1, "one row, not two");
  assert.equal(rows[0]!.count, 2, "×2 so the second copy is not hidden silently");
});

test("two holidays with the same name and date from different calendars show once", () => {
  const events = eventsDoc([holiday("mk", "a", "Christmas Day", "2026-12-25"), holiday("si", "b", "Christmas Day", "2026-12-25")]);
  const cell = build([], events).month.cells.find((entry) => entry.date === "2026-12-25")!;
  const rows = cell.entries.filter((entry) => entry.title === "Christmas Day");
  assert.equal(rows.length, 1, "collapsed to one holiday row");
  assert.equal(rows[0]!.count, 2);
  assert.equal(rows[0]!.holiday, true);
});

test("items with the same title but different times stay separate", () => {
  const items = [
    item({ kind: "reminder", title: "Meeting", date: TODAY, allDay: false, time: "11:00" }),
    item({ kind: "reminder", title: "Meeting", date: TODAY, allDay: false, time: "15:00" })
  ];
  const cell = todayCell(build(items, eventsDoc()));
  const times = cell.entries.filter((entry) => entry.title === "Meeting").map((entry) => entry.time);
  assert.deepEqual(times, ["11:00", "15:00"], "two rows, one per time");
});

test("the hero's next item is the first timed item after now, after deduplication", () => {
  const items = [
    item({ kind: "task", title: "All-day deadline", date: TODAY, allDay: true }),
    item({ kind: "reminder", title: "Standup", date: TODAY, allDay: false, time: "09:00" }), // before now (12:00)
    item({ kind: "reminder", title: "Rent money", date: TODAY, allDay: false, time: "21:00" }),
    item({ kind: "reminder", title: "rent  money", date: TODAY, allDay: false, time: "21:00" }) // duplicate of 21:00
  ];
  const page = build(items, eventsDoc(), "12:00");
  assert.equal(page.hero.next!.title, "Rent money", "the 21:00 item, not the 09:00 one before now");
  assert.equal(page.hero.next!.time, "21:00");
  assert.equal(page.hero.next!.count, 2, "the duplicate 21:00 copy was folded in, not shown as a second next");
  assert.equal(page.hero.count, 3, "deduplicated: all-day + 09:00 + 21:00 (the duplicate is one row)");
});

test("the hero falls back to the first all-day item when nothing timed is left today", () => {
  const items = [
    item({ kind: "task", title: "Pay rent", date: TODAY, allDay: true }),
    item({ kind: "reminder", title: "Standup", date: TODAY, allDay: false, time: "09:00" }) // before now
  ];
  const page = build(items, eventsDoc(), "12:00");
  assert.equal(page.hero.next!.title, "Pay rent");
  assert.equal(page.hero.next!.allDay, true);
});

test("the month grid has 42 cells, starts on a Monday, and dims days outside the month", () => {
  const page = build([], eventsDoc());
  assert.equal(page.month.cells.length, 42, "six weeks");
  // Every row begins on a Monday: Dec 2026 starts Tue, so the grid starts on 30 Nov (the Monday before).
  assert.equal(page.month.cells[0]!.date, "2026-11-30");
  for (let index = 0; index < 42; index += 7) {
    const monday = page.month.cells[index]!.date;
    const [year, month, day] = monday.split("-").map(Number) as [number, number, number];
    assert.equal(new Date(Date.UTC(year, month - 1, day)).getUTCDay(), 1, `row ${index / 7} starts on a Monday`);
  }
  assert.equal(page.month.cells[0]!.inMonth, false, "30 Nov is dimmed (outside December)");
  assert.equal(page.month.cells.find((cell) => cell.date === "2026-12-01")!.inMonth, true);
  assert.equal(page.month.cells.at(-1)!.inMonth, false, "the trailing January days are dimmed");
  assert.equal(todayCell(page).today, true, "today is flagged");
});

test("this week runs Monday to Sunday", () => {
  const page = build([], eventsDoc());
  assert.equal(page.week.start, "2026-12-14", "Monday");
  assert.equal(page.week.end, "2026-12-20", "Sunday");
  assert.equal(page.week.days.length, 7);
  assert.deepEqual(page.week.days.map((day) => day.date), ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
});

test("building the Overview does not mutate the stored items or events", () => {
  const items = [item({ kind: "task", title: "Homework", date: TODAY, allDay: false, time: "10:00" })];
  const events = eventsDoc([holiday("mk", "a", "Christmas Day", "2026-12-25")]);
  const itemsSnapshot = JSON.stringify(items);
  const eventsSnapshot = JSON.stringify(events);
  build(items, events);
  build(items, events);
  assert.equal(JSON.stringify(items), itemsSnapshot, "items untouched (display-only dedup)");
  assert.equal(JSON.stringify(events), eventsSnapshot, "events untouched");
});
