// Finance module: summary cards, Transactions / Budget / Categories tabs.
import type { Category, Transaction } from "../finance.js";
import type { FinanceSummary } from "../summary.js";
import { addDays, mondayOf, monthOf } from "../shared/dates.js";
import { formatCents, parseEuroToCents } from "../shared/money.js";
import { budgetStatus } from "../shared/budget-status.js";
import { api, save, type AppContext } from "./api.js";
import { loadBudget } from "./budget-view.js";
import { focusKey, h } from "./dom.js";

type Tab = "transactions" | "budget" | "categories";
type Filter = "all" | "fixed" | "flexible" | "income";

// The transactions list can be viewed by month (as before) or by a Monday–Sunday week (phase: week navigation).
// `week` is the Monday (YYYY-MM-DD) of the focused week; `range` says which picker is active. The budget's
// month-cut week model is separate and unchanged.
export const state: { tab: Tab; filter: Filter; range: "month" | "week"; month: string | null; week: string | null; editingId: string | null; adding: boolean } = {
  tab: "transactions", filter: "all", range: "week", month: null, week: null, editingId: null, adding: false
};

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A Monday–Sunday week as a date range, e.g. "30 Nov – 6 Dec" or (across years) "28 Dec – 3 Jan". No numbers. */
export function formatWeekRange(monday: string, sunday: string): string {
  const day = (iso: string): string => { const [, m, d] = iso.split("-").map(Number) as [number, number, number]; return `${d} ${MONTHS_SHORT[m - 1]}`; };
  return `${day(monday)} – ${day(sunday)}`;
}

// "Flexible" is shown as "Expense" everywhere (stored value stays "flexible"). "Fixed" keeps its label for the
// few places a pre-existing fixed category is still displayed, but it is no longer offered in the type dropdown.
const typeLabel: Record<Category["kind"], string> = { fixed: "Fixed", flexible: "Expense", income: "Income" };

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

function card(label: string, value: string, detail?: string, tone?: string): HTMLElement {
  return h("div", { class: "stat" }, h("div", { class: "stat-label" }, label), h("div", { class: `stat-value${tone ? ` ${tone}` : ""}` }, value), detail ? h("div", { class: "stat-detail" }, detail) : null);
}

function runwayText(summary: FinanceSummary): { value: string; detail: string } {
  const days = summary.runway.days;
  if (days === null) return { value: "—", detail: `No spending in the last ${summary.runway.windowDays} days` };
  return { value: `${days} days`, detail: `≈ ${(days / 30.44).toFixed(1)} months at ${formatCents(summary.runway.averageDailySpendCents)}/day` };
}

function categorySelect(categories: Category[], value: string, onChange: (id: string) => void, key: string): HTMLSelectElement {
  // Expense (flexible) and Income only. A Fixed group is shown just when pre-existing fixed categories exist,
  // so their transactions stay reachable; new fixed categories can no longer be made (see the type dropdown).
  const kinds: Category["kind"][] = ["flexible", "income"];
  if (categories.some((category) => category.kind === "fixed")) kinds.push("fixed");
  const groups = kinds.map((kind) =>
    h("optgroup", { label: typeLabel[kind] }, ...categories.filter((category) => category.kind === kind).map((category) => h("option", { value: category.id }, category.name))));
  return h("select", { ...focusKey(key), value, onchange: (event: Event) => onChange((event.target as HTMLSelectElement).value) }, ...groups);
}

function amountInput(cents: number | null, onChange: (cents: number) => void, context: AppContext, key: string): HTMLInputElement {
  return h("input", {
    ...focusKey(key), class: "amount-input", inputmode: "decimal", placeholder: "0.00", value: cents === null ? "" : centsToInput(cents),
    onchange: (event: Event) => {
      const input = event.target as HTMLInputElement;
      const parsed = parseEuroToCents(input.value);
      if (parsed === null || parsed <= 0) {
        context.notify("Enter an amount above zero, e.g. 12.50");
        input.value = cents === null ? "" : centsToInput(cents);
        return;
      }
      onChange(parsed);
    }
  });
}

function editRow(context: AppContext, transaction: Transaction, categories: Category[]): HTMLElement {
  const patch = (body: Record<string, unknown>): Promise<void> => save(context, () => api("PATCH", `/api/finance/transactions/${transaction.id}`, body));
  const category = categories.find((candidate) => candidate.id === transaction.categoryId);
  return h("tr", { class: "editing" },
    h("td", {}, h("input", { ...focusKey(`${transaction.id}:date`), type: "date", value: transaction.date, onchange: (event: Event) => patch({ date: (event.target as HTMLInputElement).value }) })),
    h("td", {}, categorySelect(categories, transaction.categoryId, (id) => patch({ categoryId: id }), `${transaction.id}:category`)),
    h("td", {}, h("span", { class: `type type-${category?.kind ?? "flexible"}` }, category ? typeLabel[category.kind] : "?")),
    h("td", {}, h("input", { ...focusKey(`${transaction.id}:note`), value: transaction.note, placeholder: "Note", onchange: (event: Event) => patch({ note: (event.target as HTMLInputElement).value }) })),
    h("td", { class: "num" }, amountInput(transaction.amountCents, (cents) => patch({ amountCents: cents }), context, `${transaction.id}:amount`)),
    h("td", { class: "actions" },
      h("button", { onclick: () => { state.editingId = null; void context.refresh(); } }, "Done"),
      h("button", { class: "danger", onclick: () => { state.editingId = null; return save(context, () => api("DELETE", `/api/finance/transactions/${transaction.id}`)); } }, "Delete")));
}

function viewRow(context: AppContext, transaction: Transaction, categories: Category[]): HTMLElement {
  const category = categories.find((candidate) => candidate.id === transaction.categoryId);
  const income = transaction.kind === "income";
  return h("tr", { ondblclick: () => { state.editingId = transaction.id; void context.refresh(); } },
    h("td", {}, transaction.date),
    h("td", {}, category?.name ?? transaction.categoryId),
    h("td", {}, h("span", { class: `type type-${category?.kind ?? "flexible"}` }, category ? typeLabel[category.kind] : "?")),
    h("td", { class: "note" }, transaction.note, transaction.source === "groceries" ? h("span", { class: "tag" }, "trip") : null),
    h("td", { class: `num${income ? " positive" : ""}` }, `${income ? "+" : "−"}${formatCents(transaction.amountCents)}`),
    h("td", { class: "actions" },
      h("button", { onclick: () => { state.editingId = transaction.id; void context.refresh(); } }, "Edit"),
      h("button", { class: "danger", onclick: () => save(context, () => api("DELETE", `/api/finance/transactions/${transaction.id}`)) }, "Delete")));
}

/**
 * The add form is a DRAFT: editing the date, category, note or amount only updates the draft — nothing is written
 * to the server. Only "Done" creates the transaction (one POST); "Cancel" (or closing) creates nothing. This
 * replaces the old behaviour where the amount field's change/blur created the transaction eagerly, so moving to
 * the date field after typing the amount saved it "before Done".
 */
export function addRow(context: AppContext, categories: Category[]): HTMLElement {
  const draft = {
    date: context.today,
    categoryId: categories.find((category) => category.kind === "flexible")?.id ?? categories[0]?.id ?? "",
    note: "",
    amountCents: null as number | null
  };
  const kind = (): string => typeLabel[categories.find((category) => category.id === draft.categoryId)?.kind ?? "flexible"];
  const type = h("span", { class: "type" }, kind());

  const done = (): Promise<void> | void => {
    if (draft.amountCents === null || draft.amountCents <= 0) { context.notify("Enter an amount above zero, e.g. 12.50"); return; }
    const amountCents = draft.amountCents;
    return save(context, async () => {
      const created = await api<Transaction>("POST", "/api/finance/transactions", { date: draft.date, categoryId: draft.categoryId, note: draft.note, amountCents });
      state.adding = false;
      state.editingId = created.id;
      // Follow the saved transaction's period so it is shown (a past-dated expense would otherwise be hidden by
      // the current month/week filter). Set both so whichever picker is active reveals it. On a refused date the
      // POST throws, state.adding stays true, and the form stays open with the error toast.
      state.month = monthOf(created.date);
      state.week = mondayOf(created.date);
    });
  };

  // The amount field only updates the draft (no POST); validation happens on Done.
  const amount = h("input", {
    ...focusKey("new:amount"), class: "amount-input", inputmode: "decimal", placeholder: "0.00",
    onchange: (event: Event) => {
      const parsed = parseEuroToCents((event.target as HTMLInputElement).value);
      draft.amountCents = parsed !== null && parsed > 0 ? parsed : null;
    }
  });

  return h("tr", { class: "editing adding" },
    h("td", {}, h("input", { type: "date", value: draft.date, onchange: (event: Event) => { draft.date = (event.target as HTMLInputElement).value; } })),
    h("td", {}, categorySelect(categories, draft.categoryId, (id) => { draft.categoryId = id; type.textContent = kind(); }, "new:category")),
    h("td", {}, type),
    h("td", {}, h("input", { placeholder: "Note", onchange: (event: Event) => { draft.note = (event.target as HTMLInputElement).value; } })),
    h("td", { class: "num" }, amount),
    h("td", { class: "actions" },
      h("button", { class: "primary", onclick: done }, "Done"),
      h("button", { onclick: () => { state.adding = false; void context.refresh(); } }, "Cancel")));
}

async function transactionsTab(context: AppContext, categories: Category[]): Promise<HTMLElement> {
  // Week mode (default): a Monday–Sunday range that may cross a month boundary. Month mode: a single calendar
  // month, exactly as before. Both pickers stay visible; using one activates its mode.
  const monday = state.week ?? mondayOf(context.today);
  const sunday = addDays(monday, 6);
  const month = state.month ?? (state.range === "week" ? monthOf(monday) : monthOf(context.today));
  const query = state.range === "week"
    ? `from=${monday}&to=${sunday}&type=${state.filter}`
    : `month=${month}&type=${state.filter}`;
  const transactions = await api<Transaction[]>("GET", `/api/finance/transactions?${query}`);

  const filters = (["all", "fixed", "flexible", "income"] as const).map((filter) =>
    h("button", { class: `chip${state.filter === filter ? " active" : ""}`, onclick: () => { state.filter = filter; void context.refresh(); } }, filter === "all" ? "All" : typeLabel[filter]));

  const stepWeek = (delta: number): void => { state.range = "week"; state.week = addDays(monday, delta * 7); void context.refresh(); };
  const weekPicker = h("span", { class: `week-picker${state.range === "week" ? " active" : ""}` },
    h("button", { class: "step", "aria-label": "Previous week", onclick: () => stepWeek(-1) }, "‹"),
    h("button", { class: "week-label", title: "Monday–Sunday week; click for the current week", onclick: () => { state.range = "week"; state.week = null; void context.refresh(); } }, formatWeekRange(monday, sunday)),
    h("button", { class: "step", "aria-label": "Next week", onclick: () => stepWeek(1) }, "›"));

  const rows = transactions.map((transaction) => (state.editingId === transaction.id ? editRow : viewRow)(context, transaction, categories));
  const emptyText = state.range === "week" ? "No transactions for this week and filter." : "No transactions for this month and filter.";
  return h("div", {},
    h("div", { class: "toolbar" },
      ...filters,
      weekPicker,
      h("input", { type: "month", value: month, "aria-label": "Month", class: state.range === "month" ? "active" : "", onchange: (event: Event) => { const value = (event.target as HTMLInputElement).value; state.range = "month"; state.month = value || null; void context.refresh(); } }),
      h("span", { class: "spacer" }),
      h("button", { class: "primary", onclick: () => { state.adding = true; state.editingId = null; void context.refresh().then(() => document.querySelector<HTMLElement>("[data-focus='new:amount']")?.focus()); } }, "+ Add transaction")),
    h("table", { class: "grid-table" },
      h("thead", {}, h("tr", {}, ...["Date", "Category", "Type", "Note", "Amount", "Actions"].map((label) => h("th", label === "Amount" ? { class: "num" } : {}, label)))),
      h("tbody", {}, state.adding ? addRow(context, categories) : null, ...rows,
        rows.length || state.adding ? null : h("tr", {}, h("td", { colspan: 6, class: "empty" }, emptyText)))));
}

async function budgetTab(context: AppContext, _categories: Category[]): Promise<HTMLElement> {
  const budget = await loadBudget();
  const month = budget.month;
  const weeklyOf = new Map(budget.weekly.rows.map((row) => [row.categoryId, row]));

  const monthlyInput = (categoryId: string, cents: number): HTMLInputElement =>
    amountInputAllowZero(cents, (value) => save(context, () => api("PATCH", `/api/finance/targets/${encodeURIComponent(categoryId)}`, { monthlyCents: value })), context, `${categoryId}:monthlyCents`);
  const stepper = (categoryId: string): HTMLElement[] => [-1, 1].map((direction) =>
    h("button", { class: "step", "aria-label": `${direction > 0 ? "Raise" : "Lower"} monthly limit`, onclick: () => save(context, () => api("POST", `/api/finance/targets/${encodeURIComponent(categoryId)}/step`, { period: "monthly", direction })) }, direction > 0 ? "+" : "−"));
  // The weekly cell shows the allowance and doubles as the override: typing a value stores weeklyCents (0 clears it).
  const weeklyCell = (categoryId: string, cents: number, overridden: boolean, estimated: boolean): HTMLElement =>
    h("td", { class: "num" }, h("div", { class: "target-cell" },
      amountInputAllowZero(cents, (value) => save(context, () => api("PATCH", `/api/finance/targets/${encodeURIComponent(categoryId)}`, { weeklyCents: value })), context, `${categoryId}:weeklyCents`),
      overridden ? h("span", { class: "tag", title: "Weekly override set" }, "set") : estimated ? h("span", { class: "tag muted", title: "Estimated from the most recent limit" }, "est.") : null));

  const headers = ["Category", "Monthly limit", "Spent this month", "Left", "This week (spread categories)", "Spent this week", "Status"];
  const bodyRows = month.rows.map((budgetRow) => {
    const limitCents = budgetRow.configuredCents;
    const status = budgetStatus(limitCents, budgetRow.spentCents);
    const weekly = weeklyOf.get(budgetRow.categoryId); // absent when the category is switched off for weekly spreading
    const leftCell = status.kind === "none"
      ? h("td", { class: "num muted" }, "—")
      : status.kind === "over"
        ? h("td", { class: "num over" }, `−${formatCents(status.overByCents)}`)
        : h("td", { class: "num" }, formatCents(limitCents - budgetRow.spentCents));
    const statusCell = status.kind === "none"
      ? h("td", { class: "muted" }, "—")
      : status.kind === "over"
        ? h("td", { class: "status over" }, `Over by ${formatCents(status.overByCents)}`)
        : h("td", { class: "status" }, "OK");
    // A category not spread over the week shows "—" for both weekly columns but keeps its monthly figures.
    const weekCells = weekly === undefined
      ? [h("td", { class: "num muted" }, "—"), h("td", { class: "num muted" }, "—")]
      : [
        weeklyCell(budgetRow.categoryId, weekly.allowanceCents, weekly.overrideCents !== null, weekly.estimated),
        h("td", { class: `num${weekly.spentCents > weekly.allowanceCents && weekly.allowanceCents > 0 ? " over" : ""}` }, formatCents(weekly.spentCents))
      ];
    return h("tr", {},
      h("td", {}, budgetRow.name),
      h("td", {}, h("div", { class: "target-cell" }, stepper(budgetRow.categoryId)[0]!, monthlyInput(budgetRow.categoryId, limitCents), stepper(budgetRow.categoryId)[1]!)),
      h("td", { class: "num" }, formatCents(budgetRow.spentCents)),
      leftCell,
      ...weekCells,
      statusCell);
  });

  const over = month.remainingCents < 0;
  const totalRow = h("tr", { class: "budget-total-row" },
    h("td", {}, "Total spent of total limits"),
    h("td", { class: "num" }, formatCents(month.targetCents)),
    h("td", { class: "num" }, formatCents(month.spentCents)),
    h("td", { class: `num${over ? " over" : ""}` }, over ? `−${formatCents(-month.remainingCents)}` : formatCents(month.remainingCents)),
    h("td", { class: "num" }, formatCents(budget.weekly.allowanceCents)),
    h("td", { class: "num" }, formatCents(budget.weekly.spentCents)),
    h("td", { class: over ? "status over" : "status" }, over ? `Over by ${formatCents(-month.remainingCents)}` : "OK"));

  return h("div", { class: "budget-tab" },
    h("section", { class: "panel" },
      h("h3", {}, "Monthly budget"),
      h("p", { class: "muted small" }, `One row per category: its limit, spent, what is left, and this week's allowance (monthly limit ÷ days in the month, summed over the week). − and + move a limit by ${formatCents(budget.stepCents)}; type in the week cell to override it. Weekly figures and their total cover only categories set to spread over the week (Categories tab); others show "—".`),
      h("table", { class: "grid-table budget-table" },
        h("thead", {}, h("tr", {}, ...headers.map((label) => h("th", label === "Category" || label === "Status" ? {} : { class: "num" }, label)))),
        h("tbody", {}, ...(bodyRows.length ? bodyRows : [h("tr", {}, h("td", { colspan: headers.length, class: "empty" }, "No categories with budgets yet."))])),
        h("tfoot", {}, totalRow))));
}

function amountInputAllowZero(cents: number, onChange: (cents: number) => void, context: AppContext, key: string): HTMLInputElement {
  return h("input", {
    ...focusKey(key), class: "amount-input", inputmode: "decimal", value: centsToInput(cents),
    onchange: (event: Event) => {
      const input = event.target as HTMLInputElement;
      const parsed = parseEuroToCents(input.value);
      if (parsed === null || parsed < 0) {
        context.notify("Enter a target of zero or more, e.g. 150");
        input.value = centsToInput(cents);
        return;
      }
      onChange(parsed);
    }
  });
}

function categoriesTab(context: AppContext, categories: Category[]): HTMLElement {
  const draft = { name: "", kind: "flexible" as Category["kind"], spreadWeekly: false };
  // Only Expense and Income can be chosen. "Fixed" is offered solely when the category is already fixed, so an
  // existing fixed category keeps its stored kind until the owner deliberately changes it.
  const kindSelect = (value: Category["kind"], onChange: (kind: Category["kind"]) => void, key?: string): HTMLSelectElement => {
    const kinds: Category["kind"][] = ["flexible", "income"];
    if (value === "fixed") kinds.unshift("fixed");
    return h("select", { ...(key ? focusKey(key) : {}), value, onchange: (event: Event) => onChange((event.target as HTMLSelectElement).value as Category["kind"]) },
      ...kinds.map((kind) => h("option", { value: kind }, typeLabel[kind])));
  };
  // "Spread over week" applies to Expense and Income categories only; Fixed categories never spread, so show "—".
  const spreadCell = (category: Category): HTMLElement => category.kind === "fixed"
    ? h("td", { class: "muted" }, "—")
    : h("td", {}, h("input", {
      ...focusKey(`${category.id}:spreadWeekly`), type: "checkbox", checked: category.spreadWeekly, "aria-label": `Spread ${category.name} over the week`,
      onchange: (event: Event) => save(context, () => api("PATCH", `/api/finance/categories/${category.id}`, { spreadWeekly: (event.target as HTMLInputElement).checked }))
    }));
  const add = (): Promise<void> => save(context, () => api("POST", "/api/finance/categories", draft));
  return h("section", { class: "panel narrow" },
    h("table", { class: "grid-table" },
      h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Type"), h("th", {}, "Spread over week"), h("th", {}, "Actions"))),
      h("tbody", {},
        ...categories.map((category) => h("tr", {},
          h("td", {}, h("input", { ...focusKey(`${category.id}:name`), value: category.name, onchange: (event: Event) => save(context, () => api("PATCH", `/api/finance/categories/${category.id}`, { name: (event.target as HTMLInputElement).value })) })),
          h("td", {}, kindSelect(category.kind, (kind) => save(context, () => api("PATCH", `/api/finance/categories/${category.id}`, { kind })), `${category.id}:kind`)),
          spreadCell(category),
          h("td", { class: "actions" }, h("button", { class: "danger", onclick: () => save(context, () => api("DELETE", `/api/finance/categories/${category.id}`)) }, "Delete")))),
        h("tr", { class: "adding" },
          h("td", {}, h("input", { placeholder: "New category name", oninput: (event: Event) => { draft.name = (event.target as HTMLInputElement).value; }, onkeydown: (event: KeyboardEvent) => { if (event.key === "Enter") void add(); } })),
          h("td", {}, kindSelect(draft.kind, (kind) => { draft.kind = kind; })),
          h("td", {}, h("input", { type: "checkbox", checked: draft.spreadWeekly, "aria-label": "Spread the new category over the week", onchange: (event: Event) => { draft.spreadWeekly = (event.target as HTMLInputElement).checked; } })),
          h("td", { class: "actions" }, h("button", { class: "primary", onclick: add }, "Add category"))))));
}

export async function renderFinance(container: HTMLElement, context: AppContext): Promise<void> {
  const [summary, categories] = await Promise.all([api<FinanceSummary>("GET", "/api/finance/summary"), api<Category[]>("GET", "/api/finance/categories")]);
  const runway = runwayText(summary);
  const tabs = (["transactions", "budget", "categories"] as const).map((tab) =>
    h("button", { class: `tab${state.tab === tab ? " active" : ""}`, onclick: () => { state.tab = tab; void context.refresh(); } }, tab[0]!.toUpperCase() + tab.slice(1)));
  const body = state.tab === "transactions" ? await transactionsTab(context, categories) : state.tab === "budget" ? await budgetTab(context, categories) : categoriesTab(context, categories);
  container.replaceChildren(h("div", { class: "page finance" },
    h("div", { class: "stats" },
      card("Balance", formatCents(summary.balanceCents), "Opening balance + income − spending to date", summary.balanceCents < 0 ? "negative" : undefined),
      card("Income this month", formatCents(summary.incomeCents), undefined, "positive"),
      card("Spent this month", formatCents(summary.spentCents)),
      card("Runway", runway.value, runway.detail)),
    h("div", { class: "tabs" }, ...tabs),
    body));
}
