// Locked category colours and the categories-deadlines-v1 migration. Fixtures only: temp stores, pure helpers.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  CATEGORY_COLOUR_BY_NAME, GOOGLE_EVENT_COLOURS, NO_CATEGORY_COLOUR, categoryHex, colourHexFor, lockedColourId
} from "../src/dashboard/shared/category-colours.js";
import { emptyCalendarDocument, type CalendarDocument, type Category, type Item } from "../src/dashboard/calendar/model.js";
import { applyDeadlineCategories, CATEGORIES_DEADLINES_V1, DeadlineCategoriesMigration } from "../src/dashboard/calendar/migrate.js";
import { CalendarService } from "../src/dashboard/calendar/service.js";
import { JsonDocumentStore } from "../src/dashboard/store.js";
import { emptyEventsDocument, validateEventsDocument, type EventsDocument, type StoredEvent } from "../src/dashboard/calendar/events.js";
import { emptyLinksDocument, validateLinksDocument, type LinksDocument } from "../src/dashboard/calendar/twoway.js";

const ZONE = "Europe/Ljubljana";
const LOCKED: [string, string, string][] = [
  ["Study", "9", "Blueberry"], ["Work", "7", "Peacock"], ["Admin", "8", "Graphite"],
  ["Home", "5", "Banana"], ["Health", "10", "Basil"], ["People", "4", "Flamingo"], ["Personal", "6", "Tangerine"]
];

test("locked colours: each category resolves to its fixed colour id and Google colour name", () => {
  for (const [name, id, colourName] of LOCKED) {
    assert.equal(CATEGORY_COLOUR_BY_NAME[name], id, `${name} is locked to ${id}`);
    assert.equal(GOOGLE_EVENT_COLOURS[id]!.name, colourName, `${id} is ${colourName}`);
    assert.equal(lockedColourId(name, null), id, `${name} resolves to ${id} regardless of stored colour`);
    assert.equal(lockedColourId(name, "99"), id, `${name}'s locked colour wins over a stray stored colour`);
    assert.equal(categoryHex(name, null), GOOGLE_EVENT_COLOURS[id]!.hex, `${name} shows the ${colourName} hex`);
  }
});

test("locked colours: no category and unknown colours use the one neutral colour", () => {
  assert.equal(colourHexFor(null), NO_CATEGORY_COLOUR);
  assert.equal(colourHexFor("999"), NO_CATEGORY_COLOUR, "an unknown colour id is neutral");
  assert.equal(categoryHex(null, null), NO_CATEGORY_COLOUR, "no category is neutral");
  assert.equal(colourHexFor("9"), "#3f51b5", "a known colour id resolves to its hex");
});

// ---- categories-deadlines-v1 (pure) -------------------------------------------------------------------------

function category(id: string, name: string, colour: string | null): Category {
  return { id, name, colour, subcategories: [], defaultLeadTimes: [], created: "2026-01-01T00:00:00.000Z" };
}
function item(id: string, kind: Item["kind"], categoryId: string | null, over: Partial<Item> = {}): Item {
  return {
    id, kind, title: id, categoryId, subcategoryId: null, allDay: true, date: "2026-12-20", time: null, timeZone: ZONE,
    dueDate: "2026-12-20", plannedDate: null, priority: "normal", status: "open", recurrence: null, leadTimes: null,
    snoozedUntil: null, created: "2026-01-01T00:00:00.000Z", updated: "2026-01-01T00:00:00.000Z", ...over
  };
}
function docWith(items: Item[]): CalendarDocument {
  return { ...emptyCalendarDocument(), categories: [category("c-study", "Study", "9"), category("c-work", "Work", "7")], items };
}

test("deadlines: a deadline pushed with colour 9 gets category Study", () => {
  const document = docWith([item("d1", "task", null)]);
  const counts = applyDeadlineCategories(document, new Map([["d1", "9"]]), "2026-12-16T00:00:00.000Z");
  assert.deepEqual(counts, { sorted: 1, needsCategory: 0 });
  const d1 = document.items.find((candidate) => candidate.id === "d1")!;
  assert.equal(d1.categoryId, "c-study");
  assert.equal(d1.needsCategory, undefined);
  assert.equal(d1.updated, "2026-12-16T00:00:00.000Z", "updated is bumped so the next push carries the colour");
});

test("deadlines: an uncategorised deadline with no matching colour (or none) is marked needs category", () => {
  const document = docWith([item("d2", "task", null), item("d3", "task", null)]);
  const counts = applyDeadlineCategories(document, new Map([["d2", "2"]]), "2026-12-16T00:00:00.000Z"); // d3 absent = never pushed
  assert.deepEqual(counts, { sorted: 0, needsCategory: 2 });
  for (const id of ["d2", "d3"]) {
    const found = document.items.find((candidate) => candidate.id === id)!;
    assert.equal(found.categoryId, null);
    assert.equal(found.needsCategory, true);
  }
});

test("deadlines: a manual category is never overwritten, and reminders are left alone", () => {
  const document = docWith([item("d4", "task", "c-work"), item("r1", "reminder", null)]);
  const counts = applyDeadlineCategories(document, new Map([["d4", "9"], ["r1", "9"]]), "2026-12-16T00:00:00.000Z");
  assert.deepEqual(counts, { sorted: 0, needsCategory: 0 }, "nothing uncategorised to sort");
  assert.equal(document.items.find((candidate) => candidate.id === "d4")!.categoryId, "c-work", "the hand-set category stays");
  assert.equal(document.items.find((candidate) => candidate.id === "d4")!.updated, "2026-01-01T00:00:00.000Z", "a kept item is not touched");
  assert.equal(document.items.find((candidate) => candidate.id === "r1")!.categoryId, null, "a reminder is not a deadline");
});

// ---- categories-deadlines-v1 (end to end over stores) -------------------------------------------------------

test("categories-deadlines-v1: reads the linked event's colour, sorts once, and is recorded", async () => {
  const dir = await mkdtemp(join(tmpdir(), "viral-deadlines-mig-"));
  try {
    const service = new CalendarService(join(dir, "store.json"));
    await service.store.update((draft) => { draft.categories = [category("c-study", "Study", "9"), category("c-work", "Work", "7")]; });
    const deadline = await service.createItem({ kind: "task", title: "Lab report", date: "2026-12-20", dueDate: "2026-12-20", allDay: true });
    assert.equal(deadline.categoryId, null, "created with no category");

    const events = new JsonDocumentStore<EventsDocument>(join(dir, "events.json"), validateEventsDocument, emptyEventsDocument);
    const links = new JsonDocumentStore<LinksDocument>(join(dir, "links.json"), validateLinksDocument, emptyLinksDocument);
    const storedEvent: StoredEvent = {
      calendarId: "viral", eventId: "g1", title: "Lab report", allDay: true, start: null, end: null, date: "2026-12-20",
      time: null, endTime: null, endDate: "2026-12-20", timeZone: ZONE, status: "confirmed", colour: null, appOwned: true, colorId: "9"
    };
    await events.update((draft) => { draft.events = [storedEvent]; });
    await links.update((draft) => { draft.links = [{ itemId: deadline.id, eventId: "g1", calendarId: "viral", googleUpdated: null, appUpdated: deadline.updated, pendingDelete: false }]; });

    const migration = new DeadlineCategoriesMigration(service.store, events, links);
    const first = await migration.run();
    assert.deepEqual([first.alreadyDone, first.sorted, first.needsCategory], [false, 1, 0]);
    assert.equal((await service.getItem(deadline.id)).categoryId, "c-study", "colour 9 on the linked event → Study");
    assert.ok((await service.store.read()).migrations.includes(CATEGORIES_DEADLINES_V1));

    const second = await migration.run();
    assert.equal(second.alreadyDone, true, "runs only once");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
