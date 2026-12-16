// Calendar v2 one-off migration (phase 4). Moves the old data into the new calendar store BEFORE the old
// Organise is hidden: old dashboard reminders and old Organise tasks/reminders become new items; everything else
// (notes, lists, projects, trackers, …) is exported to a file but not imported. Runs at most once (recorded in
// the store), is safe to re-run, and renames the source files to *.migrated only after a successful save — never
// deletes them. The planner is pure so tests can check the mapping from fixtures. See docs/design/calendar-v2.md.
import { randomUUID } from "node:crypto";
import * as nodeFs from "node:fs/promises";
import { localIsoDate, type IsoDate } from "../shared/dates.js";
import { writeJsonAtomic, type JsonDocumentStore, type StoreFileSystem } from "../store.js";
import type { CalendarDocument, Category, Item, ItemStatus, Priority } from "./model.js";
import type { EventsDocument, StoredEvent } from "./events.js";
import type { LinksDocument } from "./twoway.js";
import { applyEventColour, sortByColour } from "./colour-sort.js";

export const ORGANISE_V1 = "organise-v1";
export const DEADLINE_RANGE_V1 = "deadline-range-v1";
export const CATEGORIES_DEFAULTS_V1 = "categories-defaults-v1";
export const CATEGORIES_COLOURS_V2 = "categories-colours-v2";
export const CATEGORIES_SORT_ALL_V1 = "categories-sort-all-v1";
export const CATEGORIES_DEADLINES_V1 = "categories-deadlines-v1";
const timePattern = /^\d{2}:\d{2}$/;
const PRIORITIES = new Set<Priority>(["low", "normal", "high"]);

export interface MigrationResult {
  /** Whether the migration had already run (recorded in the store) and so did nothing. */
  alreadyDone: boolean;
  reminders: number;
  tasks: number;
  exported: number;
}

export interface MigrationPlan {
  items: Item[];
  exported: unknown[];
  reminders: number;
  tasks: number;
}

interface PlanContext {
  today: IsoDate;
  timeZone: string;
  now: string;
  newId: () => string;
}

function array(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object" && Array.isArray((value as Record<string, unknown>)[key])) {
    return (value as Record<string, unknown>)[key] as unknown[];
  }
  return [];
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function isoOrNull(value: unknown): IsoDate | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function priorityOf(value: unknown): Priority {
  return typeof value === "string" && PRIORITIES.has(value as Priority) ? value as Priority : "normal";
}

function base(context: PlanContext, kind: Item["kind"], title: string, date: IsoDate, status: ItemStatus): Item {
  return {
    id: context.newId(), kind, title, categoryId: null, subcategoryId: null,
    allDay: true, date, time: null, timeZone: context.timeZone,
    dueDate: null, plannedDate: null, priority: "normal", status,
    recurrence: null, leadTimes: null, snoozedUntil: null, created: context.now, updated: context.now
  };
}

/** Applies an optional HH:MM time from the source record (old data is date-only, but a time is carried if present). */
function withTime(item: Item, rawTime: unknown): Item {
  const time = typeof rawTime === "string" && timePattern.test(rawTime) ? rawTime : null;
  return time ? { ...item, allDay: false, time } : item;
}

/**
 * Pure mapping from the parsed old files to new items plus the exported remainder. "Leave category empty unless
 * it's obvious" — the old categories do not map onto the new seven, so category is always left null here.
 */
export function planMigration(sources: { dashboardReminders: unknown; organiseItems: unknown }, context: PlanContext): MigrationPlan {
  const items: Item[] = [];
  const exported: unknown[] = [];
  let reminders = 0;
  let tasks = 0;

  // Old dashboard reminders (.viral/dashboard/reminders.json): title + date, no category mapping.
  for (const raw of array(sources.dashboardReminders, "reminders")) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const title = str(record.title);
    const date = isoOrNull(record.date);
    if (title === null || date === null) continue;
    const status: ItemStatus = record.done === true ? "done" : "open";
    items.push(withTime(base(context, "reminder", title, date, status), record.time));
    reminders += 1;
  }

  // Old Organise items (.viral/dashboard/organise/items.json): only tasks and reminders become items.
  for (const raw of array(sources.organiseItems, "items")) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const type = str(record.type);
    if (type !== "task" && type !== "reminder") { exported.push(raw); continue; }
    const title = str(record.title);
    if (title === null) { exported.push(raw); continue; }
    const date = isoOrNull(record.date) ?? context.today;
    const status: ItemStatus = str(record.done_at) !== null || record.status === "done" ? "done" : "open";
    if (type === "task") {
      const item = base(context, "task", title, date, status);
      items.push(withTime({ ...item, priority: priorityOf(record.priority) }, record.time));
      tasks += 1;
    } else {
      items.push(withTime(base(context, "reminder", title, date, status), record.time));
      reminders += 1;
    }
  }

  return { items, exported, reminders, tasks };
}

function earliest(dates: (string | null)[]): string | null {
  const present = dates.filter((date): date is string => typeof date === "string" && date !== "");
  return present.length ? present.reduce((a, b) => (a < b ? a : b)) : null;
}

/**
 * Phase 5b: collapse a deadline's old date range to a single due date (its start), and flag an untimed deadline
 * all-day. Mutates the document, bumps `updated` on changed items so they re-sync, and returns how many were
 * touched. Pure apart from the passed `now`.
 */
export function collapseDeadlineRanges(document: CalendarDocument, now: string): number {
  let touched = 0;
  for (const item of document.items) {
    if (item.kind !== "task") continue;
    const start = earliest([item.plannedDate, item.dueDate, item.date]) ?? item.date;
    const nextAllDay = item.time === null ? true : item.allDay;
    if (item.plannedDate === null && item.date === start && item.dueDate === start && item.allDay === nextAllDay) continue;
    item.date = start;
    item.dueDate = start;
    item.plannedDate = null;
    item.allDay = nextAllDay;
    item.updated = now;
    touched += 1;
  }
  return touched;
}

/** Runs {@link collapseDeadlineRanges} once, recorded in the store, safe to re-run. */
export class DeadlineRangeMigration {
  private readonly clock: () => Date;
  constructor(private readonly store: JsonDocumentStore<CalendarDocument>, options: { clock?: () => Date } = {}) {
    this.clock = options.clock ?? (() => new Date());
  }
  async run(): Promise<{ alreadyDone: boolean; touched: number }> {
    const current = await this.store.read();
    if (current.migrations.includes(DEADLINE_RANGE_V1)) return { alreadyDone: true, touched: 0 };
    const now = this.clock().toISOString();
    let touched = 0;
    await this.store.update((draft) => {
      touched = collapseDeadlineRanges(draft, now);
      if (!draft.migrations.includes(DEADLINE_RANGE_V1)) draft.migrations.push(DEADLINE_RANGE_V1);
    });
    return { alreadyDone: false, touched };
  }
}

/**
 * Default Google event colour id per seeded category name (phase: category defaults). These are Google Calendar's
 * standard event colours — Study: Blueberry (9), Work: Peacock (7), Admin: Graphite (8), Home: Banana (5),
 * Health: Basil (10), People: Flamingo (4), Personal: Grape (3). Stored as the colorId string the push sends.
 */
export const DEFAULT_CATEGORY_COLOURS: Record<string, string> = {
  Study: "9", Work: "7", Admin: "8", Home: "5", Health: "10", People: "4", Personal: "3"
};

export interface CategoryDefaultsCounts { addedSubcategories: number; setColours: number; }

/**
 * Pure: for each category with no subcategories, add one named "General"; and where a category's colour is still
 * null (Google default) and its name is one of the seeded names, set the default colour above. Categories that
 * already have subcategories keep them; a colour the user has already set is never overwritten. No item, link or
 * Google data is touched — a colour change only applies on the next push (phase 5b). Mutates `document.categories`.
 */
export function applyCategoryDefaults(document: CalendarDocument, newSubcategoryId: () => string): CategoryDefaultsCounts {
  let addedSubcategories = 0;
  let setColours = 0;
  for (const category of document.categories) {
    if (category.subcategories.length === 0) {
      category.subcategories.push({ id: newSubcategoryId(), name: "General" });
      addedSubcategories += 1;
    }
    const colour = DEFAULT_CATEGORY_COLOURS[category.name];
    if (colour !== undefined && category.colour === null) {
      category.colour = colour;
      setColours += 1;
    }
  }
  return { addedSubcategories, setColours };
}

/** Runs {@link applyCategoryDefaults} once, recorded in the store, safe to re-run. */
export class CategoryDefaultsMigration {
  private readonly newId: () => string;
  constructor(private readonly store: JsonDocumentStore<CalendarDocument>, options: { newId?: () => string } = {}) {
    this.newId = options.newId ?? (() => randomUUID());
  }
  async run(): Promise<{ alreadyDone: boolean } & CategoryDefaultsCounts> {
    const current = await this.store.read();
    if (current.migrations.includes(CATEGORIES_DEFAULTS_V1)) return { alreadyDone: true, addedSubcategories: 0, setColours: 0 };
    let counts: CategoryDefaultsCounts = { addedSubcategories: 0, setColours: 0 };
    await this.store.update((draft) => {
      counts = applyCategoryDefaults(draft, this.newId);
      if (!draft.migrations.includes(CATEGORIES_DEFAULTS_V1)) draft.migrations.push(CATEGORIES_DEFAULTS_V1);
    });
    return { alreadyDone: false, ...counts };
  }
}

/**
 * categories-colours-v2: Study becomes Blueberry (9) and Personal becomes Tangerine (6), whatever they were.
 * Only those two categories (matched by exact name) change; every other category, item, link and Google event is
 * left alone. The app's colour reaches Google only on the next push of each item.
 */
export const CATEGORY_COLOURS_V2: Readonly<Record<string, string>> = { Study: "9", Personal: "6" };

export interface ColourChange { name: string; from: string | null; to: string; }

/** Pure: applies {@link CATEGORY_COLOURS_V2} and returns what changed. Mutates `document.categories`. */
export function applyCategoryColoursV2(document: CalendarDocument): ColourChange[] {
  const changes: ColourChange[] = [];
  for (const category of document.categories) {
    const colour = CATEGORY_COLOURS_V2[category.name];
    if (colour === undefined || category.colour === colour) continue;
    changes.push({ name: category.name, from: category.colour, to: colour });
    category.colour = colour;
  }
  return changes;
}

/** Runs {@link applyCategoryColoursV2} once, recorded in the store, safe to re-run. */
export class CategoryColoursV2Migration {
  constructor(private readonly store: JsonDocumentStore<CalendarDocument>) {}
  async run(): Promise<{ alreadyDone: boolean; changes: ColourChange[] }> {
    const current = await this.store.read();
    if (current.migrations.includes(CATEGORIES_COLOURS_V2)) return { alreadyDone: true, changes: [] };
    let changes: ColourChange[] = [];
    await this.store.update((draft) => {
      changes = applyCategoryColoursV2(draft);
      if (!draft.migrations.includes(CATEGORIES_COLOURS_V2)) draft.migrations.push(CATEGORIES_COLOURS_V2);
    });
    return { alreadyDone: false, changes };
  }
}

/**
 * categories-sort-all-v1: one-time re-sort of every Google-created event already in events.json by its current
 * colour, on every calendar the app reads (not just the writable target). A category set by hand is skipped
 * (kept), and app-pushed events are left alone. Nothing is written to Google. The ongoing sync sorts the same way,
 * so this only catches up events stored before the rule covered read-only calendars.
 */
export interface SortAllCounts { sorted: number; needsCategory: number; manual: number; }

/** Pure: re-sorts the events by colour, preserving manual categories and leaving app-owned events untouched. */
export function applyColourSortAll(events: readonly StoredEvent[], categories: readonly Category[]): { events: StoredEvent[]; counts: SortAllCounts } {
  const counts: SortAllCounts = { sorted: 0, needsCategory: 0, manual: 0 };
  const next = events.map((event) => {
    if (event.appOwned) return event;
    const result = applyEventColour(event, categories);
    if (result.manualCategory === true) counts.manual += 1;
    else if (result.needsCategory === true) counts.needsCategory += 1;
    else if (result.categoryId != null) counts.sorted += 1;
    return result;
  });
  return { events: next, counts };
}

/** Runs {@link applyColourSortAll} once, recorded in the calendar store, safe to re-run. */
export class ColourSortAllMigration {
  constructor(
    private readonly calendarStore: JsonDocumentStore<CalendarDocument>,
    private readonly eventsStore: JsonDocumentStore<EventsDocument>
  ) {}
  async run(): Promise<{ alreadyDone: boolean } & SortAllCounts> {
    const current = await this.calendarStore.read();
    if (current.migrations.includes(CATEGORIES_SORT_ALL_V1)) return { alreadyDone: true, sorted: 0, needsCategory: 0, manual: 0 };
    const categories = current.categories;
    let counts: SortAllCounts = { sorted: 0, needsCategory: 0, manual: 0 };
    await this.eventsStore.update((draft) => {
      const result = applyColourSortAll(draft.events, categories);
      draft.events = result.events;
      counts = result.counts;
    });
    await this.calendarStore.update((draft) => { if (!draft.migrations.includes(CATEGORIES_SORT_ALL_V1)) draft.migrations.push(CATEGORIES_SORT_ALL_V1); });
    return { alreadyDone: false, ...counts };
  }
}

/**
 * categories-deadlines-v1: give every uncategorised deadline (an app item of kind "task" with no category) a
 * category derived from the colour of its linked Google event — the colour it was pushed with, or whatever colour
 * it now carries in Google. Exactly one matching category is assigned; no match, or a deadline that was never
 * pushed (no linked colour), is marked "needs category". A deadline that already has a category (set by hand) is
 * never touched. `updated` is bumped so the existing push path carries the colour to Google on the next push;
 * nothing is written to Google here.
 */
export interface DeadlineCategoryCounts { sorted: number; needsCategory: number; }

/** Pure: assigns deadline categories from a precomputed itemId → linked-event colour id map. Mutates document.items. */
export function applyDeadlineCategories(document: CalendarDocument, colourByItemId: Map<string, string | null>, now: string): DeadlineCategoryCounts {
  const counts: DeadlineCategoryCounts = { sorted: 0, needsCategory: 0 };
  for (const item of document.items) {
    if (item.kind !== "task" || item.categoryId !== null) continue; // only uncategorised deadlines; never overwrite a set category
    const sort = sortByColour(colourByItemId.get(item.id) ?? null, document.categories);
    if (sort.categoryId !== null) { item.categoryId = sort.categoryId; delete item.needsCategory; counts.sorted += 1; }
    else { item.needsCategory = true; counts.needsCategory += 1; }
    item.updated = now;
  }
  return counts;
}

/** Runs {@link applyDeadlineCategories} once, recorded in the calendar store, safe to re-run. */
export class DeadlineCategoriesMigration {
  private readonly clock: () => Date;
  constructor(
    private readonly calendarStore: JsonDocumentStore<CalendarDocument>,
    private readonly eventsStore: JsonDocumentStore<EventsDocument>,
    private readonly linksStore: JsonDocumentStore<LinksDocument>,
    options: { clock?: () => Date } = {}
  ) {
    this.clock = options.clock ?? (() => new Date());
  }
  async run(): Promise<{ alreadyDone: boolean } & DeadlineCategoryCounts> {
    const current = await this.calendarStore.read();
    if (current.migrations.includes(CATEGORIES_DEADLINES_V1)) return { alreadyDone: true, sorted: 0, needsCategory: 0 };
    const events = await this.eventsStore.read();
    const links = await this.linksStore.read();
    // itemId → the colour of its linked Google event (the stored event's colorId, else the link's last-seen colour).
    const colourByEvent = new Map(events.events.map((event) => [`${event.calendarId}\u0000${event.eventId}`, event.colorId ?? null]));
    const colourByItem = new Map<string, string | null>();
    for (const link of links.links) {
      const key = `${link.calendarId}\u0000${link.eventId}`;
      colourByItem.set(link.itemId, colourByEvent.has(key) ? colourByEvent.get(key)! : (link.googleColorId ?? null));
    }
    const now = this.clock().toISOString();
    let counts: DeadlineCategoryCounts = { sorted: 0, needsCategory: 0 };
    await this.calendarStore.update((draft) => {
      counts = applyDeadlineCategories(draft, colourByItem, now);
      if (!draft.migrations.includes(CATEGORIES_DEADLINES_V1)) draft.migrations.push(CATEGORIES_DEADLINES_V1);
    });
    return { alreadyDone: false, ...counts };
  }
}

export interface MigrationPaths {
  dashboardReminders: string;
  organiseItems: string;
  exported: string;
}

export interface MigrationOptions {
  fs?: StoreFileSystem;
  readFile?: (path: string) => Promise<string>;
  clock?: () => Date;
  newId?: () => string;
}

/** Applies {@link planMigration} to the store and the filesystem, once, idempotently. */
export class OrganiseMigration {
  private readonly fs: StoreFileSystem;
  private readonly readFile: (path: string) => Promise<string>;
  private readonly clock: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly store: JsonDocumentStore<CalendarDocument>,
    private readonly paths: MigrationPaths,
    options: MigrationOptions = {}
  ) {
    this.fs = options.fs ?? nodeFs;
    this.readFile = options.readFile ?? ((path) => nodeFs.readFile(path, "utf8"));
    this.clock = options.clock ?? (() => new Date());
    this.newId = options.newId ?? (() => randomUUID());
  }

  private async readJson(path: string): Promise<unknown> {
    let text: string;
    try { text = await this.readFile(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
    try { return JSON.parse(text) as unknown; } catch { return null; }
  }

  async run(): Promise<MigrationResult> {
    const current = await this.store.read();
    if (current.migrations.includes(ORGANISE_V1)) return { alreadyDone: true, reminders: 0, tasks: 0, exported: 0 };

    const dashboardReminders = await this.readJson(this.paths.dashboardReminders);
    const organiseItems = await this.readJson(this.paths.organiseItems);
    const now = this.clock();
    const plan = planMigration(
      { dashboardReminders, organiseItems },
      { today: localIsoDate(now), timeZone: current.settings.timeZone, now: now.toISOString(), newId: this.newId }
    );

    // Save the new items and record the migration atomically; only then touch the source files.
    await this.store.update((draft) => {
      draft.items.push(...plan.items);
      if (!draft.migrations.includes(ORGANISE_V1)) draft.migrations.push(ORGANISE_V1);
    });
    await writeJsonAtomic(this.paths.exported, { migratedAt: now.toISOString(), items: plan.exported }, this.fs);

    // Keep the originals — only rename, after the save succeeded.
    for (const path of [this.paths.dashboardReminders, this.paths.organiseItems]) {
      await this.fs.rename(path, `${path}.migrated`).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    }

    return { alreadyDone: false, reminders: plan.reminders, tasks: plan.tasks, exported: plan.exported.length };
  }
}
