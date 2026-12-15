import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { emptyCalendarDocument, validateCalendarDocument, type CalendarDocument, type Category, type Item } from "../src/dashboard/calendar/model.js";
import { applyCategoryDefaults, CategoryDefaultsMigration, CATEGORIES_DEFAULTS_V1 } from "../src/dashboard/calendar/migrate.js";
import { JsonDocumentStore } from "../src/dashboard/store.js";

function counter(): () => string {
  let n = 0;
  return () => `sub-${++n}`;
}

function category(name: string, over: Partial<Category> = {}): Category {
  return {
    id: over.id ?? name.toLowerCase(), name, colour: over.colour ?? null,
    subcategories: over.subcategories ?? [], defaultLeadTimes: over.defaultLeadTimes ?? [1], created: "2026-01-01T00:00:00Z"
  };
}

function docWith(categories: Category[], items: Item[] = []): CalendarDocument {
  const document = emptyCalendarDocument();
  document.categories = categories;
  document.items = items;
  return document;
}

test("a category with no subcategories gets one 'General', and its default colour is set", () => {
  const document = docWith([category("Study")]);
  const counts = applyCategoryDefaults(document, counter());
  assert.deepEqual(document.categories[0]!.subcategories, [{ id: "sub-1", name: "General" }]);
  assert.equal(document.categories[0]!.colour, "9", "Study → Blueberry (9)");
  assert.deepEqual(counts, { addedSubcategories: 1, setColours: 1 });
});

test("a category that already has subcategories keeps them unchanged", () => {
  const existing = [{ id: "k1", name: "Exams" }, { id: "k2", name: "Reading" }];
  const document = docWith([category("Study", { subcategories: existing.map((sub) => ({ ...sub })) })]);
  const counts = applyCategoryDefaults(document, counter());
  assert.deepEqual(document.categories[0]!.subcategories, existing, "no 'General' added");
  assert.equal(counts.addedSubcategories, 0);
  assert.equal(document.categories[0]!.colour, "9", "colour is still set (it was null)");
});

test("a colour that is already set is not overwritten", () => {
  const document = docWith([category("Work", { colour: "11", subcategories: [{ id: "k", name: "Meetings" }] })]);
  const counts = applyCategoryDefaults(document, counter());
  assert.equal(document.categories[0]!.colour, "11", "the user's colour is kept, not replaced by Peacock (7)");
  assert.equal(counts.setColours, 0);
});

test("a category whose name is not one of the seeded names gets 'General' but no colour", () => {
  const document = docWith([category("Travel")]);
  const counts = applyCategoryDefaults(document, counter());
  assert.equal(document.categories[0]!.subcategories.length, 1);
  assert.equal(document.categories[0]!.colour, null, "no default colour for an unknown category name");
  assert.deepEqual(counts, { addedSubcategories: 1, setColours: 0 });
});

test("all seven seeded categories map to the right Google colours", () => {
  const names = ["Study", "Work", "Admin", "Home", "Health", "People", "Personal"];
  const document = docWith(names.map((name) => category(name)));
  applyCategoryDefaults(document, counter());
  const byName = new Map(document.categories.map((cat) => [cat.name, cat.colour]));
  assert.deepEqual([...byName.values()], ["9", "7", "8", "5", "10", "4", "3"]);
});

test("the migration runs once, is recorded, and re-running changes nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "viral-catdefaults-"));
  try {
    const store = new JsonDocumentStore<CalendarDocument>(join(dir, "store.json"), validateCalendarDocument, emptyCalendarDocument);
    const item: Item = {
      id: "i1", kind: "task", title: "Essay", categoryId: "study", subcategoryId: "keep-me", allDay: true, date: "2026-12-05",
      time: null, timeZone: "Europe/Ljubljana", dueDate: null, plannedDate: null, priority: "normal", status: "open",
      recurrence: null, leadTimes: null, snoozedUntil: null, created: "x", updated: "x"
    };
    await store.update((draft) => {
      draft.categories = [category("Study"), category("Work", { colour: "11" })];
      draft.items = [item];
    });

    const first = await new CategoryDefaultsMigration(store, { newId: counter() }).run();
    assert.deepEqual(first, { alreadyDone: false, addedSubcategories: 2, setColours: 1 });
    let document = await store.read();
    assert.ok(document.migrations.includes(CATEGORIES_DEFAULTS_V1), "recorded in the store");
    assert.equal(document.categories[0]!.colour, "9");
    assert.equal(document.categories[1]!.colour, "11", "the preset Work colour is untouched");
    const afterFirst = JSON.stringify(document);

    const second = await new CategoryDefaultsMigration(store, { newId: counter() }).run();
    assert.deepEqual(second, { alreadyDone: true, addedSubcategories: 0, setColours: 0 });
    document = await store.read();
    assert.equal(JSON.stringify(document), afterFirst, "re-running changes nothing");

    // Items (and their Google link fields) are unchanged by the migration.
    assert.deepEqual(document.items, [item]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
