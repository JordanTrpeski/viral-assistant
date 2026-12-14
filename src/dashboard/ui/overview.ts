// Overview: month calendar in the centre; right column with Next 7 days, Reminders and Budget.
// The chat pane is parked for the calendar-v2 rebuild (code kept in ./chat.js); see docs/design/calendar-v2.md.
import type { ReminderPanelItem } from "../overview.js";
import { colourInfo } from "../shared/colours.js";
import { addDays, daysBetween, formatWeekRange } from "../shared/dates.js";
import { formatCents } from "../shared/money.js";
import type { TimelineItem } from "../timeline.js";
import { api, type AppContext } from "./api.js";
import { monthView, weekView, type OverviewBudget } from "./budget-view.js";
import { openSource, renderCalendar } from "./calendar.js";
import { h } from "./dom.js";

interface OverviewResponse {
  today: string;
  nextSevenDays: TimelineItem[];
  reminders: ReminderPanelItem[];
  budget: OverviewBudget;
}

// `week` is any date in the focused Monday–Sunday week (null = the current week). The month view is unchanged.
const state: { budget: "week" | "month"; week: string | null } = { budget: "week", week: null };
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function dayLabel(date: string, today: string): string {
  const offset = daysBetween(today, date);
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const weekday = weekdays[(new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7];
  return `${weekday} ${day}`;
}

function timelineRow(context: AppContext, item: TimelineItem, today: string, extraClass = ""): HTMLElement {
  return h("button", { class: `timeline-row${extraClass}`, title: `${colourInfo[item.colour].label}: open in its module`, onclick: () => openSource(context, item) },
    h("span", { class: "timeline-date" }, dayLabel(item.date, today)),
    h("span", { class: `entry entry-${item.colour}` }, item.label),
    h("span", { class: "timeline-amount" }, item.amountCents === null ? "" : formatCents(item.amountCents)));
}

function nextSevenPanel(context: AppContext, data: OverviewResponse): HTMLElement {
  return h("section", { class: "panel" },
    h("h3", {}, "Next 7 days"),
    data.nextSevenDays.length
      ? h("div", { class: "timeline-list" }, ...data.nextSevenDays.map((item) => timelineRow(context, item, data.today)))
      : h("p", { class: "muted small" }, "Nothing scheduled in the next seven days."));
}

function remindersPanel(context: AppContext, data: OverviewResponse): HTMLElement {
  return h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h3", {}, "Reminders"), h("a", { class: "small", href: "#/reminders" }, "Open")),
    data.reminders.length
      ? h("div", { class: "timeline-list" }, ...data.reminders.map((item) => timelineRow(context, item, data.today, item.overdue ? " overdue" : "")))
      : h("p", { class: "muted small" }, "No open reminders in the next 30 days."));
}

function budgetPanel(context: AppContext, data: OverviewResponse): HTMLElement {
  const toggle = (mode: "week" | "month", label: string): HTMLElement =>
    h("button", { class: `chip${state.budget === mode ? " active" : ""}`, onclick: () => { state.budget = mode; void context.refresh(); } }, label);
  const weekly = data.budget.weekly;
  const setWeek = (date: string | null): void => { state.week = date; void context.refresh(); };
  // ‹ label › to move a Monday–Sunday week at a time (across month/year boundaries); the label is the date range.
  const weekNav = h("div", { class: "week-nav" },
    h("button", { class: "step", "aria-label": "Previous week", onclick: () => setWeek(addDays(weekly.start, -7)) }, "‹"),
    h("button", { class: "week-label", title: "Monday–Sunday week; click for the current week", onclick: () => setWeek(null) }, formatWeekRange(weekly.start, weekly.end)),
    h("button", { class: "step", "aria-label": "Next week", onclick: () => setWeek(addDays(weekly.start, 7)) }, "›"));
  return h("section", { class: "panel" },
    h("div", { class: "panel-head" },
      h("h3", {}, "Budget"),
      h("div", { class: "chip-group" }, toggle("week", "This week"), toggle("month", "This month")),
      h("a", { class: "small", href: "#/finance" }, "Open Finance")),
    state.budget === "week" ? h("div", {}, weekNav, weekView(weekly)) : monthView(data.budget.month));
}

export async function renderOverview(container: HTMLElement, context: AppContext): Promise<void> {
  const url = state.week ? `/api/overview?weekDate=${state.week}` : "/api/overview";
  const [calendar, data] = await Promise.all([renderCalendar(context), api<OverviewResponse>("GET", url)]);
  container.replaceChildren(h("div", { class: "overview" },
    calendar,
    h("div", { class: "right-column" },
      nextSevenPanel(context, data),
      remindersPanel(context, data),
      budgetPanel(context, data))));
}
