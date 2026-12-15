// Routes for the rebuilt Organise (phase 4): items, day/week/month views, the Today strip, search, export,
// settings and per-calendar display prefs. Backed by the phase-1 CalendarService and the phase-3 events store.
// Nothing here writes to Google. Kept separate from server.ts so the screens stay decoupled from the wiring.
import { RawResponse, type Router } from "../http.js";
import { ValidationError } from "../errors.js";
import { ReconnectRequiredError } from "./google.js";
import { localIsoDate, localIsoTime, monthOf, type IsoMonth } from "../shared/dates.js";
import { requireDate, requireMonth, isObject } from "../validation.js";
import type { DashboardContext } from "../server.js";
import { dayView, itemsToCsv, monthView, overview as calendarOverview, searchItems, todayStrip, weekView } from "./views.js";
import { buildOverviewPage } from "./overview-page.js";

function today(context: DashboardContext): string {
  return localIsoDate(context.clock());
}

function monthParam(context: DashboardContext, query: URLSearchParams): IsoMonth {
  const value = query.get("month");
  return value === null ? monthOf(today(context)) : requireMonth(value);
}

export function registerCalendarAppRoutes(router: Router, context: DashboardContext): void {
  const calendar = context.calendar;

  // Categories with per-category/subcategory item counts (phase 7), so the UI knows when a move is required.
  // Default categories (with subcategories and lead times) are seeded only on a fresh store (no categories yet).
  router.add("GET", "/api/calendar/categories", async () => {
    await calendar.seedDefaultCategoriesIfEmpty();
    const categories = await calendar.listCategories();
    const items = await calendar.listItems();
    return categories.map((category) => ({
      id: category.id, name: category.name, colour: category.colour, defaultLeadTimes: category.defaultLeadTimes,
      itemCount: items.filter((item) => item.categoryId === category.id).length,
      subcategories: category.subcategories.map((sub) => ({ id: sub.id, name: sub.name, itemCount: items.filter((item) => item.categoryId === category.id && item.subcategoryId === sub.id).length }))
    }));
  });

  router.add("POST", "/api/calendar/categories", ({ body }) => calendar.createCategory(body as never));
  router.add("PATCH", "/api/calendar/categories/:id", ({ params, body }) => {
    const patch = isObject(body) ? body : {};
    if (Array.isArray(patch.defaultLeadTimes)) return calendar.setCategoryLeadTimes(params.id!, patch.defaultLeadTimes as number[]);
    if (typeof patch.name === "string") return calendar.renameCategory(params.id!, patch.name);
    throw new ValidationError("provide a name or defaultLeadTimes");
  });
  // Delete a category. If it still has items, a `move` target is required (another category/subcategory, or
  // Unfiled = categoryId null); nothing is deleted until the move is confirmed.
  router.add("DELETE", "/api/calendar/categories/:id", async ({ params, body }) => {
    if (isObject(body) && isObject(body.move)) return calendar.moveItemsAndDeleteCategory(params.id!, body.move as { categoryId: string | null; subcategoryId?: string | null });
    await calendar.deleteCategory(params.id!);
    return { deleted: params.id };
  });

  router.add("POST", "/api/calendar/categories/:id/subcategories", ({ params, body }) => calendar.addSubcategory(params.id!, isObject(body) && typeof body.name === "string" ? body.name : ""));
  router.add("PATCH", "/api/calendar/categories/:id/subcategories/:subId", ({ params, body }) => calendar.renameSubcategory(params.id!, params.subId!, isObject(body) && typeof body.name === "string" ? body.name : ""));
  router.add("DELETE", "/api/calendar/categories/:id/subcategories/:subId", async ({ params, body }) => {
    if (isObject(body) && isObject(body.move)) return calendar.moveItemsAndDeleteSubcategory(params.id!, params.subId!, body.move as { categoryId: string | null; subcategoryId?: string | null });
    await calendar.deleteSubcategory(params.id!, params.subId!);
    return { deleted: params.subId };
  });

  // Per-category Google event colour (phase 5). The colour id must be a key from /api/calendar/google/colours.
  router.add("PATCH", "/api/calendar/categories/:id/colour", ({ params, body }) => {
    const colour = isObject(body) && (typeof body.colour === "string" || body.colour === null) ? body.colour : null;
    return calendar.setCategoryColour(params.id!, colour);
  });

  // The write target: a writable calendar that receives pushed items. The list shows only writable calendars.
  router.add("GET", "/api/calendar/google/write-target", async () => {
    const document = await context.calendarEvents.read();
    const writable = document.calendars.filter((entry) => !entry.readOnly).map((entry) => ({ id: entry.id, name: entry.name }));
    return { writeCalendarId: document.writeCalendarId, writable };
  });
  router.add("PATCH", "/api/calendar/google/write-target", async ({ body }) => {
    const chosen = isObject(body) && (typeof body.writeCalendarId === "string" || body.writeCalendarId === null) ? body.writeCalendarId : undefined;
    if (chosen === undefined) throw new ValidationError("writeCalendarId must be a calendar id or null");
    return context.calendarEvents.update((draft) => {
      if (chosen !== null) {
        const target = draft.calendars.find((entry) => entry.id === chosen);
        if (!target) throw new ValidationError("unknown calendar");
        if (target.readOnly) throw new ValidationError("that calendar is read-only; writes are only allowed to an owner/writer calendar");
      }
      draft.writeCalendarId = chosen;
      return { writeCalendarId: draft.writeCalendarId };
    });
  });

  // The Google event colour palette, read at runtime (never hardcoded). Any failure returns an empty palette so
  // the Settings page still renders; the user reconnects or syncs to populate it.
  router.add("GET", "/api/calendar/google/colours", async () => {
    try { return { colours: await context.googleCalendar.eventColours() }; }
    catch (error) { return { reconnect: error instanceof ReconnectRequiredError, colours: {} }; }
  });

  router.add("GET", "/api/calendar/settings", () => calendar.getSettings());
  router.add("PATCH", "/api/calendar/settings", ({ body }) => calendar.updateSettings(body as Record<string, unknown>));

  router.add("GET", "/api/calendar/items", ({ query }) => {
    const kind = query.get("kind");
    const status = query.get("status");
    return calendar.listItems({
      ...(kind === "task" || kind === "reminder" ? { kind } : {}),
      ...(status === "open" || status === "done" ? { status } : {})
    });
  });
  router.add("POST", "/api/calendar/items", ({ body }) => calendar.createItem(body as never));
  router.add("PATCH", "/api/calendar/items/:id", ({ params, body }) => calendar.updateItem(params.id!, body as never));
  router.add("POST", "/api/calendar/items/:id/complete", async ({ params, body }) => {
    const occurrence = isObject(body) && typeof body.occurrenceDate === "string" ? body.occurrenceDate : undefined;
    await calendar.completeItem(params.id!, occurrence);
    return calendar.getItem(params.id!).catch(() => ({ id: params.id, completed: true }));
  }, 200);
  router.add("POST", "/api/calendar/items/:id/reopen", async ({ params }) => {
    await calendar.reopenItem(params.id!);
    return calendar.getItem(params.id!).catch(() => ({ id: params.id, reopened: true }));
  }, 200);
  router.add("DELETE", "/api/calendar/items/:id", async ({ params, query, body }) => {
    const scope = query.get("scope") ?? (isObject(body) && typeof body.scope === "string" ? body.scope : null);
    const occurrenceDate = query.get("occurrenceDate") ?? (isObject(body) && typeof body.occurrenceDate === "string" ? body.occurrenceDate : undefined);
    await calendar.deleteItem(params.id!, {
      ...(scope === "occurrence" || scope === "future" || scope === "series" ? { scope } : {}),
      ...(occurrenceDate ? { occurrenceDate } : {})
    });
    return { deleted: params.id };
  });

  // The Deleted list (phase 6): items wait 7 days before purge; Restore and Delete now per entry.
  router.add("GET", "/api/calendar/trash", async () => {
    const entries = await calendar.listTrash();
    return entries.map((entry) => ({
      id: entry.id, reason: entry.reason, deletedAt: entry.deletedAt, expiresAt: entry.expiresAt,
      title: entry.item.title, kind: entry.item.kind, date: entry.item.date, allDay: entry.item.allDay, time: entry.item.time
    }));
  });
  router.add("POST", "/api/calendar/trash/:id/restore", ({ params }) => calendar.restore(params.id!), 200);
  router.add("POST", "/api/calendar/trash/:id/delete-now", async ({ params }) => { await calendar.deleteNow(params.id!); return { deleted: params.id }; }, 200);

  // Event ids the app owns (linked to an app item). Their Google events are hidden from the views so a pushed
  // deadline/event is not shown twice — once as its app item and once as the stored Google event.
  const ownedEventIds = async (): Promise<Set<string>> => new Set((await context.calendarLinks.read()).links.map((link) => link.eventId));

  router.add("GET", "/api/calendar/view", async ({ query }) => {
    const mode = query.get("mode") ?? "week";
    const date = query.get("date") ? requireDate(query.get("date")!) : today(context);
    const items = await calendar.listItems();
    const events = await context.calendarEvents.read();
    const owned = await ownedEventIds();
    if (mode === "day") return dayView(date, items, events, today(context), owned);
    if (mode === "month") return monthView(monthParam(context, query), items, events, today(context), owned);
    return weekView(date, items, events, today(context), owned);
  });

  router.add("GET", "/api/calendar/today", async () => {
    const items = await calendar.listItems();
    const events = await context.calendarEvents.read();
    return todayStrip(today(context), items, events, await ownedEventIds());
  });

  router.add("GET", "/api/calendar/overview", async ({ query }) => {
    const date = query.get("date") ? requireDate(query.get("date")!) : today(context);
    const items = await calendar.listItems();
    const events = await context.calendarEvents.read();
    return calendarOverview(date, monthOf(date), items, events, today(context), await ownedEventIds());
  });

  // The Overview page (hero + this week + full six-week month) with display-only deduplication. Read-only: it
  // reads the same items and events as the other views and arranges them; it never writes to the store or Google.
  router.add("GET", "/api/calendar/home", async ({ query }) => {
    const date = query.get("date") ? requireDate(query.get("date")!) : today(context);
    const items = await calendar.listItems();
    const events = await context.calendarEvents.read();
    const categories = await calendar.listCategories();
    return buildOverviewPage({ date, today: today(context), nowTime: localIsoTime(context.clock()), items, events, categories, ownedEventIds: await ownedEventIds() });
  });

  router.add("GET", "/api/calendar/search", async ({ query }) => ({ items: searchItems(await calendar.listItems(), query.get("q") ?? "") }));
  router.add("GET", "/api/calendar/export.csv", async () => new RawResponse(itemsToCsv(await calendar.listItems()), "text/csv; charset=utf-8", "calendar-export.csv"));

  router.add("GET", "/api/calendar/prefs", async () => {
    const document = await context.calendarEvents.read();
    return {
      calendars: document.calendars.map((cal) => ({
        id: cal.id, name: cal.name, readOnly: cal.readOnly,
        highlight: document.prefs[cal.id]?.highlight ?? false,
        hidden: document.prefs[cal.id]?.hidden ?? false
      }))
    };
  });
  router.add("PATCH", "/api/calendar/prefs/:calendarId", ({ params, body }) => context.calendarEvents.update((draft) => {
    const id = params.calendarId!;
    const pref = draft.prefs[id] ?? { highlight: false, hidden: false };
    if (isObject(body) && typeof body.highlight === "boolean") pref.highlight = body.highlight;
    if (isObject(body) && typeof body.hidden === "boolean") pref.hidden = body.hidden;
    draft.prefs[id] = pref;
    return { id, ...pref };
  }), 200);
}
