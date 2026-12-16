// Organise Overview: a hero for today, this week as one row per day, and the full month as a six-week grid.
// Duplicates are collapsed into one row by the server (display only) and marked ×N so no copy is hidden.
import { formatWeekRange } from "../shared/dates.js";
import { api, type AppContext } from "./api.js";
import { loadCategories, pickCategoryControl } from "./cal-common.js";
import { h } from "./dom.js";

type EntryKind = "deadline" | "event" | "holiday";
interface OverviewEntry {
  title: string; kind: EntryKind; date: string; time: string | null; allDay: boolean;
  categoryId: string | null; holiday: boolean; done: boolean; count: number;
}
interface OverviewDay { date: string; entries: OverviewEntry[]; }
interface OverviewWeek { start: string; end: string; days: OverviewDay[]; }
interface OverviewMonthCell { date: string; day: number; inMonth: boolean; today: boolean; entries: OverviewEntry[]; total: number; }
interface OverviewMonth { month: string; cells: OverviewMonthCell[]; }
interface OverviewHero { date: string; next: OverviewEntry | null; count: number; }
interface LegendCategory { id: string; name: string; }
interface OverviewPage { date: string; hero: OverviewHero; week: OverviewWeek; month: OverviewMonth; categories: LegendCategory[]; }

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// A stable display colour per category, assigned by position in the category list (the stored colour is a Google
// colour id, not a CSS colour). Google events and holidays are not category-coloured.
const CATEGORY_COLOURS = ["#7c3aed", "#0f766e", "#ca8a04", "#b45309", "#be185d", "#0891b2", "#2563eb"];

function weekdayShort(date: string): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return WEEKDAYS[(new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7]!;
}

function dayMonth(date: string): string {
  const [, , day] = date.split("-").map(Number) as [number, number, number];
  const short = formatWeekRange(date, date).split(" – ")[0]!; // "15 Dec"
  return `${weekdayShort(date)} ${short}`;
}

function entryColour(entry: OverviewEntry, categories: LegendCategory[]): string | null {
  if (entry.holiday) return null;
  if (entry.categoryId === null) return "var(--accent)";
  const index = categories.findIndex((category) => category.id === entry.categoryId);
  return index >= 0 ? CATEGORY_COLOURS[index % CATEGORY_COLOURS.length]! : "var(--accent)";
}

function badge(entry: OverviewEntry): string {
  return entry.count > 1 ? ` ×${entry.count}` : "";
}

function heroCard(hero: OverviewHero): HTMLElement {
  const next = hero.next;
  const sub = next === null
    ? "Nothing scheduled today"
    : next.allDay
      ? `All day · ${hero.count} ${hero.count === 1 ? "item" : "items"} today`
      : `Next up at ${next.time} · ${hero.count} ${hero.count === 1 ? "item" : "items"} today`;
  return h("section", { class: "card ov-hero" },
    h("div", { class: "ov-h" }, `Today · ${dayMonth(hero.date)}`),
    h("p", { class: "ov-big" }, next === null ? "Nothing scheduled" : `${next.title}${badge(next)}`),
    h("p", { class: "ov-sub" }, sub));
}

function lane(entries: OverviewEntry[], categories: LegendCategory[]): HTMLElement {
  return h("span", { class: "ov-lane" }, ...entries.map((entry) => {
    const when = entry.allDay ? "" : ` ${entry.time}`;
    const colour = entryColour(entry, categories);
    const cls = `ov-pill${entry.holiday ? " hol" : ""}${entry.done ? " done" : ""}`;
    return h("span", { class: cls, ...(colour ? { style: `background:${colour}` } : {}) }, `${entry.title}${when}${badge(entry)}`);
  }));
}

function weekCard(week: OverviewWeek, categories: LegendCategory[]): HTMLElement {
  return h("section", { class: "card" },
    h("div", { class: "ov-h" }, `This week · ${formatWeekRange(week.start, week.end)}`),
    ...week.days.map((day) => h("div", { class: "ov-bar" },
      h("span", { class: "ov-d" }, dayMonth(day.date)),
      day.entries.length ? lane(day.entries, categories) : h("span", { class: "ov-empty" }, "Nothing scheduled"))));
}

function monthCell(cell: OverviewMonthCell, categories: LegendCategory[]): HTMLElement {
  const shown = cell.entries.slice(0, 3);
  const more = cell.total - shown.length;
  const lines = shown.map((entry) => {
    const colour = entryColour(entry, categories);
    return h("span", { class: `ov-x${entry.holiday ? " hol" : ""}`, ...(colour ? { style: `color:${colour}` } : {}) },
      `${entry.title}${entry.allDay || entry.time === null ? "" : ` ${entry.time}`}${badge(entry)}`);
  });
  return h("div", { class: `ov-cell${cell.inMonth ? "" : " out"}${cell.today ? " today" : ""}` },
    h("b", {}, String(cell.day)), ...lines,
    more > 0 ? h("span", { class: "ov-more" }, `+${more} more`) : h("span", {}));
}

function monthCard(month: OverviewMonth, categories: LegendCategory[]): HTMLElement {
  const [year, monthNumber] = month.month.split("-").map(Number) as [number, number];
  return h("section", { class: "card" },
    h("div", { class: "ov-h" }, `This month · ${MONTHS[monthNumber - 1]} ${year}`),
    h("div", { class: "ov-grid" },
      ...WEEKDAYS.map((label) => h("div", { class: "ov-hd" }, label)),
      ...month.cells.map((cell) => monthCell(cell, categories))),
    h("div", { class: "ov-legend" },
      ...categories.map((category, index) => h("span", {},
        h("i", { style: `background:${CATEGORY_COLOURS[index % CATEGORY_COLOURS.length]}` }), category.name)),
      h("span", { class: "muted" }, "×N: copies from more than one source")));
}

interface NeedsCategoryItem { id: string; title: string; date: string; time: string | null; allDay: boolean; kind: "task" | "reminder"; needsCategory?: boolean; }

/** Google events whose colour matched no category (or several): shown until a category is picked. */
function needsCategoryCard(context: AppContext, items: NeedsCategoryItem[], categories: { id: string; name: string }[]): HTMLElement | null {
  if (!items.length) return null;
  return h("section", { class: "card ov-needs" },
    h("div", { class: "ov-h" }, `Needs category · ${items.length}`),
    ...items.map((item) => h("div", { class: "cal-row item" },
      h("span", { class: "cal-when" }, `${item.date}${item.allDay || item.time === null ? "" : ` ${item.time}`}`),
      h("span", { class: "cal-title" }, item.title),
      pickCategoryControl(context, item, categories))));
}

export async function renderCalendarOverview(container: HTMLElement, context: AppContext): Promise<void> {
  const [data, items, categories] = await Promise.all([
    api<OverviewPage>("GET", "/api/calendar/home"),
    api<NeedsCategoryItem[]>("GET", "/api/calendar/items"),
    loadCategories()
  ]);
  const needs = items.filter((item) => item.needsCategory === true).sort((left, right) => left.date.localeCompare(right.date));
  container.replaceChildren(h("div", { class: "page ov-page" },
    h("h2", {}, "Overview"),
    heroCard(data.hero),
    needsCategoryCard(context, needs, categories),
    weekCard(data.week, data.categories),
    monthCard(data.month, data.categories)));
}
