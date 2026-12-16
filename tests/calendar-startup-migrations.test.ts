// Startup migration runner: every pending calendar migration runs in order, each isolated, logging one line each
// (including "already applied"). Fixtures only: temp stores, captured logs. See src/dashboard/calendar/startup-migrations.ts.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CalendarService } from "../src/dashboard/calendar/service.js";
import { JsonDocumentStore } from "../src/dashboard/store.js";
import { emptyEventsDocument, validateEventsDocument, type EventsDocument } from "../src/dashboard/calendar/events.js";
import { emptyLinksDocument, validateLinksDocument, type LinksDocument } from "../src/dashboard/calendar/twoway.js";
import {
  CategoryColoursV2Migration, CategoryDefaultsMigration, ColourSortAllMigration, DeadlineCategoriesMigration, DeadlineRangeMigration, OrganiseMigration
} from "../src/dashboard/calendar/migrate.js";
import {
  calendarStartupMigrations, runCalendarMigrations, type MigrationLog, type StartupMigration
} from "../src/dashboard/calendar/startup-migrations.js";

/** A calendar store seeded with only the three old migrations and three categories (Study=1, Personal=3, Work=7). */
async function seededStore(dir: string): Promise<{ service: CalendarService; events: JsonDocumentStore<EventsDocument>; links: JsonDocumentStore<LinksDocument> }> {
  const service = new CalendarService(join(dir, "store.json"));
  await service.store.update((draft) => {
    draft.categories = [
      { id: "c-study", name: "Study", colour: "1", subcategories: [{ id: "s1", name: "General" }], defaultLeadTimes: [1], created: "2026-01-01T00:00:00.000Z" },
      { id: "c-personal", name: "Personal", colour: "3", subcategories: [{ id: "s2", name: "General" }], defaultLeadTimes: [1], created: "2026-01-01T00:00:00.000Z" },
      { id: "c-work", name: "Work", colour: "7", subcategories: [{ id: "s3", name: "General" }], defaultLeadTimes: [1], created: "2026-01-01T00:00:00.000Z" }
    ];
    draft.migrations = ["organise-v1", "deadline-range-v1", "categories-defaults-v1"];
  });
  const events = new JsonDocumentStore<EventsDocument>(join(dir, "events.json"), validateEventsDocument, emptyEventsDocument);
  const links = new JsonDocumentStore<LinksDocument>(join(dir, "links.json"), validateLinksDocument, emptyLinksDocument);
  return { service, events, links };
}

/** The six real migrations wired against a seeded store, as cli.ts wires them. */
function startupList(service: CalendarService, events: JsonDocumentStore<EventsDocument>, links: JsonDocumentStore<LinksDocument>, dir: string): StartupMigration[] {
  return calendarStartupMigrations({
    organise: new OrganiseMigration(service.store, { dashboardReminders: join(dir, "r.json"), organiseItems: join(dir, "o.json"), exported: join(dir, "e.json") }),
    deadline: new DeadlineRangeMigration(service.store),
    categoryDefaults: new CategoryDefaultsMigration(service.store),
    categoryColoursV2: new CategoryColoursV2Migration(service.store),
    colourSortAll: new ColourSortAllMigration(service.store, events),
    deadlineCategories: new DeadlineCategoriesMigration(service.store, events, links)
  });
}

function capturingLog(): { log: MigrationLog; info: string[]; error: string[] } {
  const info: string[] = [];
  const error: string[] = [];
  return { log: { info: (line) => info.push(line), error: (line) => error.push(line) }, info, error };
}

test("startup: a store with only the three old migrations runs categories-colours-v2 and categories-sort-all-v1", async () => {
  const dir = await mkdtemp(join(tmpdir(), "viral-startup-mig-"));
  try {
    const { service, events, links } = await seededStore(dir);
    const { log, info, error } = capturingLog();
    const outcomes = await runCalendarMigrations(startupList(service, events, links, dir), log);

    assert.deepEqual(error, [], "no migration failed");
    assert.deepEqual(outcomes.map((outcome) => `${outcome.name}:${outcome.status}`), [
      "organise-v1:already", "deadline-range-v1:already", "categories-defaults-v1:already",
      "categories-colours-v2:applied", "categories-sort-all-v1:applied", "categories-deadlines-v1:applied"
    ], "the newer migrations run; the three old ones report already applied, in order");
    assert.deepEqual(info, [
      "[calendar] organise-v1: already applied",
      "[calendar] deadline-range-v1: already applied",
      "[calendar] categories-defaults-v1: already applied",
      "[calendar] categories-colours-v2: Study 1 → 9, Personal 3 → 6",
      "[calendar] categories-sort-all-v1: sorted 0, needs category 0, manual kept 0",
      "[calendar] categories-deadlines-v1: sorted 0, needs category 0"
    ], "exactly one line per migration, including the already-applied ones");

    const stored = await service.store.read();
    assert.deepEqual(stored.migrations, ["organise-v1", "deadline-range-v1", "categories-defaults-v1", "categories-colours-v2", "categories-sort-all-v1", "categories-deadlines-v1"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("startup: categories-colours-v2 sets Study to 9 and Personal to 6 and changes no other category", async () => {
  const dir = await mkdtemp(join(tmpdir(), "viral-startup-mig-"));
  try {
    const { service, events, links } = await seededStore(dir);
    await runCalendarMigrations(startupList(service, events, links, dir), capturingLog().log);
    const categories = await service.listCategories();
    assert.equal(categories.find((category) => category.name === "Study")!.colour, "9");
    assert.equal(categories.find((category) => category.name === "Personal")!.colour, "6");
    assert.equal(categories.find((category) => category.name === "Work")!.colour, "7", "Work is untouched");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("startup: each migration runs once; a second startup logs 'already applied' and changes nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "viral-startup-mig-"));
  try {
    const { service, events, links } = await seededStore(dir);
    await runCalendarMigrations(startupList(service, events, links, dir), capturingLog().log);
    const afterFirst = await service.store.read();

    const second = capturingLog();
    const outcomes = await runCalendarMigrations(startupList(service, events, links, dir), second.log);

    assert.deepEqual(second.error, []);
    assert.ok(outcomes.every((outcome) => outcome.status === "already"), "every migration is already applied on the second run");
    assert.deepEqual(second.info, [
      "[calendar] organise-v1: already applied",
      "[calendar] deadline-range-v1: already applied",
      "[calendar] categories-defaults-v1: already applied",
      "[calendar] categories-colours-v2: already applied",
      "[calendar] categories-sort-all-v1: already applied",
      "[calendar] categories-deadlines-v1: already applied"
    ]);
    const afterSecond = await service.store.read();
    assert.deepEqual(afterSecond.migrations, afterFirst.migrations, "the migrations list is unchanged");
    assert.deepEqual(afterSecond.categories, afterFirst.categories, "no category changed on the second run");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("startup: a migration that throws is logged and the rest still run (one failure never skips the others)", async () => {
  const order: string[] = [];
  const migrations: StartupMigration[] = [
    { name: "first-ok", run: async () => { order.push("first-ok"); return { alreadyDone: false, summary: "did a thing" }; } },
    { name: "boom", run: async () => { order.push("boom"); throw new Error("store on fire"); } },
    { name: "third-ok", run: async () => { order.push("third-ok"); return { alreadyDone: true, summary: "" }; } }
  ];
  const { log, info, error } = capturingLog();
  const outcomes = await runCalendarMigrations(migrations, log);

  assert.deepEqual(order, ["first-ok", "boom", "third-ok"], "the migration after the failing one still ran");
  assert.deepEqual(outcomes.map((outcome) => outcome.status), ["applied", "failed", "already"]);
  assert.deepEqual(info, ["[calendar] first-ok: did a thing", "[calendar] third-ok: already applied"]);
  assert.deepEqual(error, ["[calendar] boom failed: store on fire"]);
});
