// The finance add form is a UI behaviour: these tests drive it with a tiny DOM + fetch shim and assert that
// only "Done" creates a transaction. Changing the date/amount/category, or cancelling, must POST nothing.
import assert from "node:assert/strict";
import test from "node:test";

// ---- minimal DOM shim (only what dom.ts's h() and the add row use) ----------------------------------------
interface FakeNode {
  tag: string; attrs: Record<string, string>; dataset: Record<string, string>; className: string;
  value: string; textContent: string; disabled: boolean; children: (FakeNode | string)[];
  handlers: Record<string, (event: { target: FakeNode }) => unknown>;
  addEventListener(type: string, fn: (event: { target: FakeNode }) => unknown): void;
  setAttribute(key: string, value: string): void;
  append(...children: (FakeNode | string)[]): void;
  replaceChildren(...children: (FakeNode | string)[]): void;
  querySelector(): null; focus(): void;
}

function makeElement(tag: string): FakeNode {
  return {
    tag, attrs: {}, dataset: {}, className: "", value: "", textContent: "", disabled: false, children: [], handlers: {},
    addEventListener(type, fn) { this.handlers[type] = fn; },
    setAttribute(key, value) { this.attrs[key] = value; },
    append(...children) { for (const child of children) this.children.push(child); },
    replaceChildren(...children) { this.children = children; },
    querySelector() { return null; }, focus() { /* no-op */ }
  };
}

(globalThis as unknown as { document: { createElement(tag: string): FakeNode } }).document = { createElement: makeElement };

interface FetchCall { method: string; url: string; body: unknown; }
const fetchCalls: FetchCall[] = [];
(globalThis as unknown as { fetch: (url: string, init?: { method?: string; body?: string }) => Promise<unknown> }).fetch =
  async (url, init) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    fetchCalls.push({ method, url, body });
    const created = { id: "t1", kind: "flexible", fixed: false, source: "manual", createdAt: "x", updatedAt: "x", note: "", ...(body ?? {}) };
    return { status: 201, ok: true, json: async () => created };
  };

// Import AFTER the shims are in place (the module reads document/fetch only at call time, but be safe).
const { addRow, state, formatWeekRange } = await import("../src/dashboard/ui/finance.js");

const categories = [
  { id: "salary", name: "Salary", kind: "income" as const },
  { id: "groceries", name: "Groceries", kind: "flexible" as const }
];

function context(): { today: string; notes: string[]; notify(m: string): void; refresh(): Promise<void>; navigate(): void } {
  const notes: string[] = [];
  return { today: "2026-12-14", notes, notify: (message) => { notes.push(message); }, refresh: async () => undefined, navigate: () => undefined };
}

function find(node: FakeNode | string, predicate: (node: FakeNode) => boolean): FakeNode | null {
  if (typeof node === "string") return null;
  if (predicate(node)) return node;
  for (const child of node.children) { const hit = find(child, predicate); if (hit) return hit; }
  return null;
}
const dateField = (row: FakeNode): FakeNode => find(row, (n) => n.tag === "input" && n.attrs.type === "date")!;
const amountField = (row: FakeNode): FakeNode => find(row, (n) => n.tag === "input" && n.dataset.focus === "new:amount")!;
const button = (row: FakeNode, label: string): FakeNode => find(row, (n) => n.tag === "button" && n.children.includes(label))!;
const fire = (node: FakeNode, type: "change" | "click", value?: string): unknown => {
  if (value !== undefined) node.value = value;
  return node.handlers[type]?.({ target: node });
};

function reset(): void { state.adding = true; state.editingId = null; state.month = null; fetchCalls.length = 0; }

test("add form: changing the date, amount and category writes nothing (no create before Done)", async () => {
  reset();
  const ctx = context();
  const row = addRow(ctx as never, categories as never) as unknown as FakeNode;
  fire(amountField(row), "change", "12.50");            // enter amount
  fire(dateField(row), "change", "2026-11-02");          // change date to last month
  const category = find(row, (n) => n.tag === "select")!;
  fire(category, "change", "salary");                    // change category
  assert.equal(fetchCalls.length, 0, "no request runs until Done");
  assert.equal(state.adding, true, "the form is still open");
});

test("add form: Cancel after typing an amount creates nothing", async () => {
  reset();
  const ctx = context();
  const row = addRow(ctx as never, categories as never) as unknown as FakeNode;
  fire(amountField(row), "change", "9.99");
  fire(button(row, "Cancel"), "click");
  assert.equal(fetchCalls.length, 0, "cancel writes nothing");
  assert.equal(state.adding, false, "the form closed");
});

test("add form: Done with a past date writes exactly one transaction in that month", async () => {
  reset();
  const ctx = context();
  const row = addRow(ctx as never, categories as never) as unknown as FakeNode;
  fire(amountField(row), "change", "20.00");
  fire(dateField(row), "change", "2026-11-02");
  await fire(button(row, "Done"), "click");

  const posts = fetchCalls.filter((call) => call.method === "POST" && call.url === "/api/finance/transactions");
  assert.equal(posts.length, 1, "exactly one create request");
  assert.deepEqual([(posts[0]!.body as { date: string }).date, (posts[0]!.body as { amountCents: number }).amountCents], ["2026-11-02", 2000]);
  assert.equal(state.month, "2026-11", "the view follows the saved transaction's month");
  assert.equal(state.adding, false);
  assert.equal(state.editingId, "t1");
});

test("add form: Done with no amount creates nothing and asks for an amount", async () => {
  reset();
  const ctx = context();
  const row = addRow(ctx as never, categories as never) as unknown as FakeNode;
  await fire(button(row, "Done"), "click");
  assert.equal(fetchCalls.length, 0, "no amount, no create");
  assert.ok(ctx.notes.some((note) => /amount/i.test(note)), "it asks for an amount");
  assert.equal(state.adding, true, "the form stays open");
});

test("week picker: labels a Monday-Sunday week by its date range, including across a year boundary", () => {
  assert.equal(formatWeekRange("2026-11-30", "2026-12-06"), "30 Nov – 6 Dec");
  assert.equal(formatWeekRange("2026-12-28", "2027-01-03"), "28 Dec – 3 Jan");
});
