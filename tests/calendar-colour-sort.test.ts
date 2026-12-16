// Sorting Google events into categories by colour (categories-colours-v2). Fixtures only: fake Google, temp stores.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { sortByColour, colourIdOf } from "../src/dashboard/calendar/colour-sort.js";
import { emptyEventsDocument, validateEventsDocument, type EventFetchRequest, type EventFetchResult, type EventsDocument } from "../src/dashboard/calendar/events.js";
import type { GoogleCalendar, WriteResult } from "../src/dashboard/calendar/google.js";
import { applyCategoryColoursV2, CATEGORIES_COLOURS_V2, CategoryColoursV2Migration } from "../src/dashboard/calendar/migrate.js";
import { emptyCalendarDocument, type Category } from "../src/dashboard/calendar/model.js";
import { CalendarService } from "../src/dashboard/calendar/service.js";
import { CalendarSync } from "../src/dashboard/calendar/sync.js";
import {
  TwoWaySync, emptyConflictsDocument, emptyLinksDocument, validateConflictsDocument, validateLinksDocument,
  type ConflictsDocument, type GoogleWriter, type LinksDocument
} from "../src/dashboard/calendar/twoway.js";
import { JsonDocumentStore } from "../src/dashboard/store.js";

const ZONE = "Europe/Ljubljana";

function category(id: string, name: string, colour: string | null): Category {
  return { id, name, colour, subcategories: [], defaultLeadTimes: [], created: "2026-01-01T00:00:00.000Z" };
}

/** The seven categories with the colours they have after categories-colours-v2. */
const sorted = [
  category("study", "Study", "9"), category("work", "Work", "7"), category("admin", "Admin", "8"), category("home", "Home", "5"),
  category("health", "Health", "10"), category("people", "People", "4"), category("personal", "Personal", "6")
];

test("colour sort: colorId 9 sorts into Study and colorId 6 into Personal", () => {
  assert.deepEqual(sortByColour("9", sorted), { categoryId: "study", needsCategory: false, outcome: "sorted" });
  assert.deepEqual(sortByColour("6", sorted), { categoryId: "personal", needsCategory: false, outcome: "sorted" });
});

test("colour sort: an unmatched colour, or no colour, is left uncategorised and marked needs category", () => {
  assert.deepEqual(sortByColour("11", sorted), { categoryId: null, needsCategory: true, outcome: "no-match" });
  assert.deepEqual(sortByColour(null, sorted), { categoryId: null, needsCategory: true, outcome: "no-match" }, "default calendar colour matches nothing");
  assert.equal(colourIdOf({ colorId: "" }), null);
  assert.equal(colourIdOf({}), null);
  assert.equal(colourIdOf({ colorId: "6" }), "6");
});

test("colour sort: a colour shared by two categories is marked needs category, not guessed", () => {
  const clash = [...sorted, category("gym", "Gym", "9")];
  assert.deepEqual(sortByColour("9", clash), { categoryId: null, needsCategory: true, outcome: "ambiguous" });
});

// ---- the one-time migration ---------------------------------------------------------------------------------

test("migration categories-colours-v2: Study → 9 and Personal → 6, nothing else, and only once", async () => {
  const document = emptyCalendarDocument();
  document.categories = [category("study", "Study", "1"), category("personal", "Personal", "3"), category("work", "Work", "7"), category("own", "Study group", "1"), category("home", "Home", null)];
  const before = structuredClone(document);
  const changes = applyCategoryColoursV2(document);
  assert.deepEqual(changes, [{ name: "Study", from: "1", to: "9" }, { name: "Personal", from: "3", to: "6" }]);
  assert.deepEqual(document.categories.map((entry) => [entry.name, entry.colour]), [["Study", "9"], ["Personal", "6"], ["Work", "7"], ["Study group", "1"], ["Home", null]]);
  assert.deepEqual(document.items, before.items);

  const dir = await mkdtemp(join(tmpdir(), "viral-colours-v2-"));
  try {
    const service = new CalendarService(join(dir, "store.json"));
    const study = await service.createCategory({ name: "Study", colour: "1" });
    await service.createCategory({ name: "Personal", colour: "3" });
    const work = await service.createCategory({ name: "Work", colour: "7" });
    const item = await service.createItem({ kind: "reminder", title: "Lecture", date: "2027-02-10", time: "09:00", categoryId: study.id });
    const migration = new CategoryColoursV2Migration(service.store);
    const first = await migration.run();
    assert.deepEqual([first.alreadyDone, first.changes.length], [false, 2]);
    assert.ok((await service.store.read()).migrations.includes(CATEGORIES_COLOURS_V2), "recorded in the store");
    await service.setCategoryColour(study.id, "2"); // the owner changes Study afterwards
    const second = await migration.run();
    assert.deepEqual([second.alreadyDone, second.changes], [true, []], "runs once");
    const after = await service.listCategories();
    assert.deepEqual(after.map((entry) => [entry.name, entry.colour]), [["Study", "2"], ["Personal", "6"], ["Work", "7"]], "the later change is kept; Work untouched");
    assert.deepEqual(await service.getItem(item.id), item, "items are untouched");
    assert.equal(work.colour, "7");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// ---- two-way over a fake target calendar --------------------------------------------------------------------

class FakeGoogle implements GoogleWriter {
  events = new Map<string, Record<string, unknown>>();
  calls = { insert: 0, patch: 0, delete: 0 };
  private tick = 0;
  private stamp(): string { this.tick += 1; return new Date(Date.UTC(2027, 0, 1, 0, 0, 0, this.tick)).toISOString(); }
  async hasWriteScope(): Promise<boolean> { return true; }
  async fetchEvents(_calendarId: string, request: EventFetchRequest): Promise<EventFetchResult> {
    if (request.pageToken) return { status: "ok", items: [], nextSyncToken: null, nextPageToken: null };
    return { status: "ok", items: [...this.events.values()], nextSyncToken: "tok", nextPageToken: null };
  }
  async insertEvent(_calendarId: string, body: Record<string, unknown>): Promise<WriteResult> {
    this.calls.insert += 1; const id = `g${this.calls.insert}`;
    const event = { ...body, id, updated: this.stamp() }; this.events.set(id, event);
    return { status: "ok", event };
  }
  async patchEvent(_calendarId: string, eventId: string, body: Record<string, unknown>): Promise<WriteResult> {
    this.calls.patch += 1; const event = { ...(this.events.get(eventId) ?? {}), ...body, id: eventId, updated: this.stamp() }; this.events.set(eventId, event);
    return { status: "ok", event };
  }
  async deleteEvent(_calendarId: string, eventId: string): Promise<{ status: "ok" }> { this.calls.delete += 1; this.events.delete(eventId); return { status: "ok" }; }
  googleEvent(id: string, colorId: string | null, updated: string, extra: Record<string, unknown> = {}): void {
    this.events.set(id, {
      id, status: "confirmed", summary: `Event ${id}`, updated, ...(colorId ? { colorId } : {}),
      start: { dateTime: "2027-02-10T09:00:00+01:00", timeZone: ZONE }, end: { dateTime: "2027-02-10T10:00:00+01:00" }, ...extra
    });
  }
  edit(id: string, patch: Record<string, unknown>): void { this.events.set(id, { ...this.events.get(id)!, ...patch }); }
}

interface Harness { dir: string; service: CalendarService; links: JsonDocumentStore<LinksDocument>; google: FakeGoogle; two: TwoWaySync; setNow(date: string): void; }

async function harness(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), "viral-colour-sort-"));
  let now = new Date("2027-01-01T00:00:00.000Z");
  const clock = (): Date => now;
  const service = new CalendarService(join(dir, "store.json"), { clock });
  for (const entry of sorted) await service.createCategory({ name: entry.name, colour: entry.colour });
  const events = new JsonDocumentStore<EventsDocument>(join(dir, "events.json"), validateEventsDocument, emptyEventsDocument);
  await events.update((draft) => {
    draft.calendars = [{ id: "viral", name: "Viral test", colour: null, readOnly: false, syncToken: null }, { id: "ro", name: "Holidays", colour: null, readOnly: true, syncToken: null }];
    draft.writeCalendarId = "viral";
  });
  const links = new JsonDocumentStore<LinksDocument>(join(dir, "links.json"), validateLinksDocument, emptyLinksDocument);
  const conflicts = new JsonDocumentStore<ConflictsDocument>(join(dir, "conflicts.json"), validateConflictsDocument, emptyConflictsDocument);
  const google = new FakeGoogle();
  const two = new TwoWaySync(google, service, events, links, conflicts, { clock, zone: () => ZONE });
  return { dir, service, links, google, two, setNow: (date) => { now = new Date(date); } };
}

async function itemFor(h: Harness, eventId: string) {
  const link = (await h.links.read()).links.find((entry) => entry.eventId === eventId)!;
  return h.service.getItem(link.itemId);
}

async function categoryName(h: Harness, id: string | null): Promise<string | null> {
  return id === null ? null : (await h.service.listCategories()).find((entry) => entry.id === id)?.name ?? null;
}

test("two-way: Google-created events on the target are sorted by colour — 9 Study, 6 Personal, others need a category", async () => {
  const h = await harness();
  try {
    h.google.googleEvent("blue", "9", "2027-02-01T00:00:00.000Z");
    h.google.googleEvent("orange", "6", "2027-02-01T00:00:00.000Z");
    h.google.googleEvent("red", "11", "2027-02-01T00:00:00.000Z");
    h.google.googleEvent("plain", null, "2027-02-01T00:00:00.000Z");
    await h.two.reconcile();
    assert.equal(await categoryName(h, (await itemFor(h, "blue")).categoryId), "Study");
    assert.equal(await categoryName(h, (await itemFor(h, "orange")).categoryId), "Personal");
    for (const id of ["red", "plain"]) {
      const item = await itemFor(h, id);
      assert.deepEqual([item.categoryId, item.needsCategory], [null, true], `${id} is left uncategorised and marked`);
    }
    assert.equal((await itemFor(h, "blue")).needsCategory, undefined, "a sorted item carries no flag");
    assert.equal((await h.links.read()).links.find((link) => link.eventId === "red")?.googleColorId, "11", "the colour is stored on the link");
    assert.deepEqual([h.google.calls.insert, h.google.calls.patch], [0, 0], "sorting writes nothing to Google");
    await h.two.reconcile();
    assert.deepEqual([h.google.calls.insert, h.google.calls.patch], [0, 0], "a second sync changes nothing and writes nothing");
  } finally { await rm(h.dir, { recursive: true, force: true }); }
});

test("two-way: a Google colour change newer than the app's category moves the event", async () => {
  const h = await harness();
  try {
    h.google.googleEvent("e1", "9", "2027-02-01T00:00:00.000Z");
    await h.two.reconcile();
    assert.equal(await categoryName(h, (await itemFor(h, "e1")).categoryId), "Study");
    h.google.edit("e1", { colorId: "6", updated: "2027-03-01T00:00:00.000Z" }); // recoloured in Google, after the app's last change
    await h.two.reconcile();
    assert.equal(await categoryName(h, (await itemFor(h, "e1")).categoryId), "Personal");
    h.google.edit("e1", { colorId: "3", updated: "2027-04-01T00:00:00.000Z" }); // a colour no category has
    await h.two.reconcile();
    const item = await itemFor(h, "e1");
    assert.deepEqual([item.categoryId, item.needsCategory], [null, true], "newer but unmatched: emptied and marked, not guessed");
    assert.equal(h.google.calls.patch, 0, "Google's colour is never changed by sorting");
  } finally { await rm(h.dir, { recursive: true, force: true }); }
});

test("two-way: a Google colour change older than the app's category change does not move the event", async () => {
  const h = await harness();
  try {
    h.google.googleEvent("e1", "9", "2027-02-01T00:00:00.000Z");
    await h.two.reconcile();
    const item = await itemFor(h, "e1");
    const work = (await h.service.listCategories()).find((entry) => entry.name === "Work")!;
    h.setNow("2027-05-01T00:00:00.000Z");
    await h.service.updateItem(item.id, { categoryId: work.id }); // the owner picks Work in the app
    h.google.edit("e1", { colorId: "6", updated: "2027-04-01T00:00:00.000Z" }); // an earlier recolour in Google
    await h.two.reconcile();
    assert.equal(await categoryName(h, (await h.service.getItem(item.id)).categoryId), "Work", "the newer app category wins");

    // The same rule without a pending app edit: a link synced before colours were read (no colour recorded).
    h.google.googleEvent("e2", "9", "2027-02-01T00:00:00.000Z");
    await h.two.reconcile();
    const second = await itemFor(h, "e2");
    h.setNow("2027-06-01T00:00:00.000Z");
    const health = (await h.service.listCategories()).find((entry) => entry.name === "Health")!;
    const picked = await h.service.updateItem(second.id, { categoryId: health.id });
    await h.links.update((draft) => {
      const link = draft.links.find((entry) => entry.eventId === "e2")!;
      link.appUpdated = picked.updated; // already in sync with the app
      delete link.googleColorId; // colour never recorded
    });
    h.google.edit("e2", { colorId: "6", updated: "2027-05-15T00:00:00.000Z" }); // older than the app's change
    await h.two.reconcile();
    assert.equal(await categoryName(h, (await h.service.getItem(second.id)).categoryId), "Health", "an older Google colour does not move it");
  } finally { await rm(h.dir, { recursive: true, force: true }); }
});

test("two-way: an event the app pushed keeps its category when its colour changes in Google", async () => {
  const h = await harness();
  try {
    const study = (await h.service.listCategories()).find((entry) => entry.name === "Study")!;
    const item = await h.service.createItem({ kind: "reminder", title: "Lecture", date: "2027-02-10", time: "09:00", categoryId: study.id });
    await h.two.reconcile();
    const eventId = (await h.links.read()).links[0]!.eventId;
    assert.equal(h.google.events.get(eventId)?.colorId, "9", "pushed with the category's colour");
    h.google.edit(eventId, { colorId: "6", updated: "2027-09-01T00:00:00.000Z" });
    await h.two.reconcile();
    const after = await h.service.getItem(item.id);
    assert.deepEqual([after.categoryId, after.needsCategory], [study.id, undefined]);
  } finally { await rm(h.dir, { recursive: true, force: true }); }
});

test("picking a category clears needs category and does not touch Google until the next push", async () => {
  const h = await harness();
  try {
    h.google.googleEvent("red", "11", "2027-02-01T00:00:00.000Z");
    await h.two.reconcile();
    const item = await itemFor(h, "red");
    const people = (await h.service.listCategories()).find((entry) => entry.name === "People")!;
    h.setNow("2027-03-01T00:00:00.000Z");
    const picked = await h.service.updateItem(item.id, { categoryId: people.id });
    assert.deepEqual([picked.categoryId, picked.needsCategory], [people.id, undefined]);
    assert.equal(h.google.events.get("red")?.colorId, "11", "picking changes nothing in Google");
    assert.equal(h.google.calls.patch, 0);
  } finally { await rm(h.dir, { recursive: true, force: true }); }
});

// ---- read-only calendars ------------------------------------------------------------------------------------

test("read-only calendars: their events keep no colour and are never categorised; the target's events keep colorId", async () => {
  const dir = await mkdtemp(join(tmpdir(), "viral-colour-ro-"));
  try {
    const service = new CalendarService(join(dir, "store.json"));
    for (const entry of sorted) await service.createCategory({ name: entry.name, colour: entry.colour });
    const store = new JsonDocumentStore<EventsDocument>(join(dir, "events.json"), validateEventsDocument, emptyEventsDocument);
    await store.update((draft) => { draft.writeCalendarId = "viral"; draft.calendars = [{ id: "viral", name: "Viral test", colour: null, readOnly: false, syncToken: null }]; });
    const calendars: GoogleCalendar[] = [
      { id: "viral", name: "Viral test", accessRole: "owner", primary: false, writable: true, colour: null },
      { id: "ro", name: "Holidays", accessRole: "reader", primary: false, writable: false, colour: "#16a765" },
      { id: "work", name: "Work (shared)", accessRole: "reader", primary: false, writable: false, colour: null }
    ];
    const raw = (id: string): Record<string, unknown> => ({ id, status: "confirmed", summary: id, colorId: "9", start: { dateTime: "2027-02-10T09:00:00+01:00" }, end: { dateTime: "2027-02-10T10:00:00+01:00" } });
    const source = {
      async listCalendars() { return calendars; },
      async fetchEvents(calendarId: string): Promise<EventFetchResult> { return { status: "ok", items: [raw(`${calendarId}-1`)], nextSyncToken: "t", nextPageToken: null }; }
    };
    await new CalendarSync(source, store, { clock: () => new Date("2027-01-01T00:00:00Z"), zone: () => ZONE }).syncAll();
    const stored = (await store.read()).events;
    assert.equal(stored.find((event) => event.calendarId === "viral")?.colorId, "9", "the target event keeps its colorId");
    for (const id of ["ro", "work"]) assert.equal("colorId" in stored.find((event) => event.calendarId === id)!, false, `${id}: no colour read`);
    assert.deepEqual(await service.listItems(), [], "the read-only sync never creates or categorises items");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
