# Dashboard build — assumptions and decisions

Every entry is **assumed, revisit**. Each was decided without stopping to ask, as the build brief required.
Entries 1–6 come from the brief. The rest were decided during the build, grouped by milestone.

## From the brief

1. **Weekly and monthly targets are independent.** Changing one never changes the other. — assumed, revisit
2. **Editing a past transaction recalculates that month's totals live.** Totals are never cached; every summary is computed from the stored transactions on each request. — assumed, revisit
3. **Budget and Categories are tabs inside Finance, and also summarised on the Overview.** — assumed, revisit
4. **Templates show in a right-hand column on the Groceries shopping list view.** — assumed, revisit
5. **The − and + step is 10 EUR, set in config** (`dashboard.budgetStepCents: 1000` in `viral-dev.config.json`). — assumed, revisit
6. **The UI is a single plain HTML, CSS and TypeScript page served by a loopback-only daemon, with no external CDN and no new frameworks.** — assumed, revisit

## M1 — Data model

7. **There is no existing HTTP daemon on `main`.** The desktop daemon exists only on the unmerged `feat/m06-desktop-final` and `feat/m05-voice-clean` branches. This build therefore adds its own small loopback server, `viral-dev dashboard` (built on `node:http`, no new dependencies), instead of depending on unmerged work. — assumed, revisit
8. **Category kinds are Fixed, Flexible and Income.** The design says categories are Fixed or Flexible, but income also needs a category, because unknown categories are rejected. Income is a third kind. — assumed, revisit
9. **The transaction kind is derived from its category:** Fixed → `bill`, Flexible → `expense`, Income → `income`. A request may send `kind`, but it must match the category or it is rejected with 400. The `fixed` flag is stored and always equals "category is Fixed". — assumed, revisit
10. **Default categories are seeded on first run:** Rent, Phone, Subscriptions (Fixed); Groceries, Entertainment, Transport (Flexible); Salary (Income). Category ids are slugs of the name, so `groceries` is a stable id for grocery trips. — assumed, revisit
11. **Budget targets exist only for Flexible categories.** Fixed bills are committed, not targeted. A target of 0 means "no target". The − control stops at 0. — assumed, revisit
12. **Opening balance** (`settings.openingBalanceCents`) is the balance before the first recorded transaction. It is the one money value that may be zero or negative. It is edited on the Settings page. — assumed, revisit
13. **A category cannot change kind or be deleted while transactions use it** (400 with the count), so transaction kinds stay consistent. Renaming is always allowed. — assumed, revisit
14. **Unknown category ids inside a payload return 400 ("Unknown category"); an unknown id in the URL returns 404.** — assumed, revisit
15. **Unknown fields in a payload are rejected with 400**, so typos fail loudly instead of silently doing nothing. — assumed, revisit
16. **Dates are calendar dates (`YYYY-MM-DD`) in the person's local time zone.** "Today" is the server machine's local date. Date arithmetic uses UTC internally so daylight-saving changes never shift a day. — assumed, revisit
17. **Storage:** finance in `.viral/finance/finance.json`; groceries, reminders and dashboard data in `.viral/dashboard/*.json`. Writes go to a uniquely named temp file in the same directory, then `rename`. Writes are serialized per file. A failed write leaves both the file and the in-memory state unchanged. A corrupt file is reported as an error, never silently replaced with defaults. Both folders are added to `.gitignore`. — assumed, revisit
18. **A transaction dated today or earlier is "done"; a later one is "scheduled".** This is its timeline status. — assumed, revisit

## M2 — Finance

19. **Balance** = opening balance + income − (expenses + bills), counting only transactions dated today or earlier. — assumed, revisit
20. **"Income this month" and "Spent this month" count only transactions dated today or earlier.** Future-dated bills are commitments; they show in the month budget's "Committed bills", not as spent. — assumed, revisit
21. **Runway** = balance ÷ average daily spend (expenses + bills) over the last 90 days including today, in whole days, also shown as ≈ months (÷ 30.44). No spending in the window shows "—". A balance of zero or less gives 0 days. — assumed, revisit
22. **A week cut at the month edge gets a prorated weekly target:** round(weekly × days ÷ 7), to the cent. Example: a 7 000-cent weekly target on the one-day week of Sunday 1 November becomes 1 000 cents. — assumed, revisit
23. **Weekly and monthly budgets count only `expense` transactions in Flexible categories.** Bills (Fixed) are never split across weeks; they appear only in the month view as committed, with their due dates, whether or not the date has passed. — assumed, revisit
24. **Inline editing.** A row enters edit mode with Edit (or a double-click). Each field saves on change, with no confirmation. Done leaves edit mode. Delete removes the row immediately, with no confirmation, as the design requires. — assumed, revisit
25. **"+ Add transaction" opens an inline row at the top.** It is created as soon as it has a valid amount, so date, category and note should be set first. Later edits to that row save live. — assumed, revisit
26. **The top bar shows "Tokens today: n/a".** Viral's efficiency telemetry records no token counts, so `/api/status` returns `tokensToday: null` with an explanatory note, rather than inventing a number. — assumed, revisit
27. **Daemon status** comes from polling `GET /api/status` every 10 seconds: green "Daemon online" when it answers, red "Daemon offline" when it does not. — assumed, revisit
28. **Security of the loopback server.** It binds only to 127.0.0.1, ::1 or localhost; config refuses any other host. It also rejects non-loopback clients, and Host headers that are not loopback (403, a DNS-rebinding defence). Request bodies must be `application/json` (415 otherwise), which blocks cross-site form posts. Bodies are capped at 1 MB. Static serving is a fixed allow-list: `/`, `/styles.css` and `/assets/{ui,shared}/<name>.js`. — assumed, revisit
29. **The page and stylesheet are read from `src/dashboard/ui/`; browser modules come from the compiled `dist/src/dashboard/{ui,shared}/`.** The UI is split into several small TypeScript modules for readability; it is still one page with no framework and no CDN. Run `pnpm run build` before starting the dashboard. — assumed, revisit
30. **Dark theme**, because the design specified no theme and dark suits the fixed category colours. — assumed, revisit
31. **The route set** is listed in `docs/build/build-report.md`. Creation returns 201, deletion 204, an unknown route 404, and a wrong method 405. — assumed, revisit
32. **New config.** A `dashboard` section was added to `viral-dev.config.json` with `host`, `port` (4174) and `budgetStepCents` (1000). This is the only change to that file, and the brief allows it. — assumed, revisit

## M3 — Groceries

33. **Groceries reaches Finance only through a small `FinancePort` connector** (create, update and delete the trip's expense), never by reading or writing `finance.json`, following the repository's connector-first rule. — assumed, revisit
34. **Completing a trip** takes the ticked items and needs a unit price for each. It writes **one** Finance expense in the Groceries category, for Σ quantity × unit price in cents, with the note "Groceries trip — <store>" and `source: "groceries"`. It records each item's price in the price history and removes the bought items from the list; unticked items stay. — assumed, revisit
35. **If saving the trip fails after the expense was written, the expense is deleted again**, so Finance and Groceries never disagree. The trip is also refused if the list changed in between. — assumed, revisit
36. **The Groceries category is found by id `groceries`, or by a Flexible category named Groceries.** If neither exists, completing a trip returns 400 and asks you to create one. — assumed, revisit
37. **Editing a trip** (date, store, or item quantities and prices) updates its expense's amount, date and note, and regenerates that trip's price entries. **Deleting a trip** deletes its expense and its price entries. If the expense was already deleted in Finance, the trip is kept and marked "Expense deleted in Finance"; deleting a trip's expense in Finance does not delete the trip. — assumed, revisit
38. **Prices** are per unit, in cents, grouped per item case- and space-insensitively ("Bread" = "bread "). **Price watch** lists items whose latest price differs from the one before it, with the change in cents and percent (one decimal), biggest change first. Price entries can also be added, edited and deleted by hand. — assumed, revisit
39. **New shopping-list items default to the item's latest known price**, if there is one. The price can be cleared or changed. — assumed, revisit
40. **Template Start adds the template's items to the list, skipping any name already waiting there unbought** (case-insensitive), and says which were skipped. — assumed, revisit
41. **Quantities are whole numbers ≥ 1.** Each trip needs at least one item; to remove the last item, delete the trip. — assumed, revisit
42. **The browser client always sends a JSON body on POST, PATCH and PUT** (`{}` when there is nothing to send), because the server refuses writes without `application/json`. A headless-browser check found this bug on the template Start button before commit. — assumed, revisit

## M4 — Calendar

43. **The calendar shows whole Monday-first weeks**, including the greyed leading and trailing days of the neighbouring months, along with their entries. — assumed, revisit
44. **Order within a day** is Bills, Income, Gym, Viral, Personal, Spending, Reminder, then label A–Z. The first two are shown, followed by "+N more". Clicking "+N more" expands that day in place, and "Show less" collapses it. — assumed, revisit
45. **Hidden legend categories are removed from the cells before "+N more" is counted**, so N never includes hidden entries. The `/api/calendar?hidden=…` query does this on the server. — assumed, revisit
46. **The legend's hide and show choice is a per-viewer preference kept in browser `localStorage`.** It is not saved data and is not shared. The calendar works normally if storage is unavailable. — assumed, revisit
47. **Prepare-by entries** appear as separate grey Reminder entries ("Prepare: <label>") on the prepare-by date. Hiding "Reminder" in the legend hides them. *(Changed in M6:)* a prepare-by entry is done only when its reminder is done or the event date has passed. A prepare-by date that has passed before the event is **overdue**, not done, so it stays in the Reminders panel in red. — assumed, revisit
48. **Clicking a calendar entry opens the module that owns it**: transactions open Finance, reminders and prepare-by entries open Reminders. That is where you change it, as the design's "change it in its module" principle requires. — assumed, revisit
49. **Entries whose date is today or earlier are drawn slightly faded ("done")**; future entries are full colour. — assumed, revisit

## M5 — Overview

50. **Right column width** is 380px at 1600px and wider, and 320px below that. The calendar takes the rest. The right column scrolls by itself if its panels are taller than the screen, which can happen at 1280×800. — assumed, revisit
51. **Next 7 days covers today plus the six following days** and shows every timeline entry in that window (bills, income, spending, reminders, prepare-by), including today's already-done entries. Each row shows date, coloured label and amount, and clicking it opens the owning module. — assumed, revisit
52. **The Overview Reminders panel** shows open (not done) reminders and prepare-by entries that are overdue or due within the next 30 days, soonest first, at most eight. Overdue dates are red. "Open" links to the Reminders page. — assumed, revisit
53. **The Budget panel toggles between "This week" and "This month".** The toggle state is kept only while the page is open. The − and + target controls live in Finance only (Finance > Budget); the Overview budget is read-only and offers a plain "Open Finance" link instead of editing targets in place. — decided by owner
54. **The chat placeholder is an empty dashed box labelled "Chat, coming later"** that fills the remaining height of the right column. No chat or voice code was built. — assumed, revisit
55. **`/api/overview`** returns the right column's data (next seven days, reminders, budget) in one response. It uses the same timeline and budget functions as the calendar and Finance, so all views agree. — assumed, revisit

## M6 — Reminders

56. **The Reminders nav item is a working page** in this build. The brief listed Reminders next to the greyed-out items but also said "as a separate page", and the design says only Gym, Projects and Viral tasks are greyed out. The design is the source of truth. — assumed, revisit
57. **A reminder's category can be any of the seven calendar colour categories**, defaulting to Reminder (grey). This lets a gym session or a Viral task be a dated reminder before those modules exist. — assumed, revisit
58. **Prepare-by.** Personal reminders get `prepareBy` = date − 14 days unless the request sends a date, or `null` for none. Other categories default to none. `prepareBy` must be on or before the reminder date (400 otherwise). Moving the date moves a default prepare-by with it; a custom prepare-by stays where it is. Switching a reminder to Personal adds the default if it has none. — assumed, revisit
59. **Reminders have a done flag.** Ticking it saves immediately, takes the reminder and its prepare-by entry out of the Overview panel, and fades it on the calendar. It stays on the Reminders page under Done or All. — assumed, revisit
60. **Personal dates appear twice**: as a pink entry on the date itself and as a grey "Prepare:" entry on the prepare-by date. Both show on the calendar, in Next 7 days when in range, and in the Reminders panel. — assumed, revisit
61. **The Reminders page lists reminders with Open, Done and All filters**, ordered by date, with an inline add row and live inline editing. A side column shows the next 30 days of open reminders and prepare-by entries, the same data as the Overview panel. — assumed, revisit
62. **Storage:** `.viral/dashboard/reminders.json`, written with the same atomic store as everything else. — assumed, revisit

## Not built (out of scope by the brief)

63. Model-backed chat replies and voice (see the Chat section below: the text chat UI exists, but replies are a fixed placeholder), the Gym, Projects and Viral tasks modules (greyed out in the nav), and any connector other than Finance ↔ Groceries. — assumed, revisit

## Chat (text, UI only)

64. **Chat is UI and storage only.** There are threads (a permanent "Main" plus named threads that can be created, renamed and deleted), a message list, a composer and the routes under `/api/chat`. Ollama and every other model are not connected, and no model calls are made. — assumed, revisit
65. **Every reply is the fixed placeholder "Chat is not connected to a model yet."** It is stored as an ordinary `assistant` message, written in the same atomic write as the user's message, so the flow can be tested end to end. — assumed, revisit
66. **Retention is undecided; nothing is deleted automatically.** A thread and its messages stay in `.viral/dashboard/chat/<thread-id>.json` until the owner deletes the thread. The pane says "Kept until you delete it. Retention rule not decided yet." — assumed, revisit
67. **The expanded or normal state of the chat pane is stored per browser** (`localStorage`, key `viral.chat.expanded`). It is not shared, and it falls back to normal size if storage is unavailable. When expanded, the calendar and the other right-column panels are removed from the Overview and the chat fills it, up to 1100px wide. — assumed, revisit
68. **Details decided while building the chat:**
   - Thread names are trimmed and must be 1–40 characters; duplicate names are allowed. Message text is trimmed and must be 1–2000 characters.
   - Main is created on first use and cannot be renamed or deleted (400).
   - Thread ids are `main` or a UUID. Anything else is a 404 before any file access, so an id cannot point at another file.
   - Rename is by the ✎ button or by double-clicking a tab. Delete (✕) is immediate, with no confirmation, and returns you to Main.
   - The thread you are viewing and an unsent draft are kept only while the page is open.
   — assumed, revisit

## Chat commands (actions, validation, confirm flow; no model)

69. **The brief for this step was cut off** mid-sentence at "Undo of an edit restores the…". Undo was completed in the obvious way: an add is removed, an edit gets its previous values back, a delete gets the same record back (same id), and a budget target gets its previous value. Nothing after the cut-off was built. — assumed, revisit
70. **No model is connected.** The production proposer (`PlaceholderProposer`) never proposes anything and only replies "Chat is not connected to a model yet." Tests inject `StubProposer`, which returns whatever proposal the test sets. In the real app, proposals therefore cannot appear until a model is connected. — assumed, revisit
71. **The action list is the six actions in `src/dashboard/commands/actions.ts`, and nothing else is accepted.** `add_income` takes the same fields as `add_expense`; note and date are optional, and date defaults to today. `edit_transaction` must change at least one of amount, category, note or date. `get_balance` takes no fields. — assumed, revisit
72. **Category types per action:**
    - `add_expense` accepts Fixed categories (saved as a bill) and Flexible categories (saved as an expense).
    - `add_income` accepts only Income categories.
    - `set_budget_target` accepts only Flexible categories.
    - An edit's new category must stay in the same group: Income, or Fixed/Flexible.
    - Matching is the exact name or id first, then a case-insensitive, trimmed match. A proposal never creates a category; a miss is rejected with the list of valid names. — assumed, revisit
73. **Amounts.**
    - An amount must be a JSON number; strings like "12.50" are rejected.
    - It must be finite, greater than 0, and at least 1 cent after rounding half-up to cents. It must be at most `dashboard.chatMaxAmountCents`, a new config key defaulting to 500000 (€5,000).
    - A budget target set from chat must also be greater than 0.
    - **New config key** in `viral-dev.config.json`: `dashboard.chatMaxAmountCents`. — assumed, revisit
74. **Dates.**
    - Words: "today", "yesterday" and "tomorrow". A weekday name means its most recent occurrence on or before today. "last <weekday>" is strictly before today; "next <weekday>" is strictly after.
    - ISO `YYYY-MM-DD` is accepted. Years before 2000 are rejected.
    - **Future dates are allowed everywhere** (flexible expenses, income and bills alike). Anything dated after today passes validation and is flagged "(future date)" in the preview; nothing is rejected for being in the future. — decided by owner
75. **Target "last"** is the most recent transaction created by a confirmed chat proposal *in this thread*. It does not fall back to an older one: if that transaction no longer exists, the proposal is rejected. An undone add is removed from the thread's list, so "last" then means the one before it. — assumed, revisit
76. **get_balance is read-only and answered directly in the reply**, with no proposal and no confirm. — assumed, revisit
77. **Proposals.**
    - Each has an 8-hex-character id, a preview line, flags and a status, stored in the thread file.
    - A proposal expires 10 minutes after it is created; "expired" is derived from that time when the thread is read, nothing is deleted.
    - Confirming or cancelling a proposal that is expired, confirmed, cancelled or undone returns 400. An unknown or malformed id returns 404.
    - `POST …/messages` returns `outcome: "reply" | "proposal" | "invalid"` along with the stored messages. It writes only to the chat thread, never to Finance. — assumed, revisit
78. **Confirm re-checks the data through Finance.** If the target was deleted or the category removed in the meantime, it returns 400 "This proposal can no longer be applied: …" and the proposal stays pending. Confirm, cancel and undo run one at a time, so a proposal is applied at most once. If the thread cannot be saved after a write, the write is reversed. — assumed, revisit
79. **Undo.**
    - Tokens are held in memory only, so a restart ends the 10-second window. Each token works once.
    - Only the most recent chat write can be undone.
    - An undo is refused (400) if the entry no longer has the exact values the chat write left, for example because it was edited in Finance since. Comparing values rather than timestamps matters: a test caught that two edits within the same millisecond share a timestamp.
    - Undo of a delete puts back the original record, using the new `FinanceService.restoreTransaction`. — assumed, revisit
80. **Transactions created from chat have `source: "chat"`.** This is a new source value, next to manual and groceries. — assumed, revisit
81. **The UI change is the minimum needed to act on a proposal.** Proposal messages show Confirm and Cancel. A confirmed write shows Undo for its 10 seconds. Validation errors are listed in the reply. Confirm, cancel and undo routes return 200. — assumed, revisit

## Chat model connection (Ollama)

82. **The model is given only four things:** the user's message, today's date (ISO), the six actions with their field schemas, and the existing category names grouped by type (Fixed, Flexible, Income). No transaction data, balances, history, or other threads are sent to the model. — assumed, revisit
83. **Timeout is 30 seconds per call, from `dashboard.timeoutMs`.** One request, no streaming, no automatic retry. On timeout or an unreachable Ollama the proposer returns the reply "Chat could not reach the model right now." and logs the reason; it never throws into the chat route. Any other model failure (invalid JSON, an action outside the list, or action "none") falls back to the existing plain placeholder reply, so plain-message behaviour is unchanged. — assumed, revisit
84. **Reasoning blocks are stripped before parsing.** Qwen3 can wrap its answer in a `<think>…</think>` block (and sometimes ```json fences); both are removed, then the first `{…}` object is parsed. Structured output is requested only through a strict JSON-only system prompt — the shared loopback adapter in `src/local` exposes no `format` parameter, and this step reused that adapter rather than writing a second HTTP client or widening its contract. Ollama 0.40.6 (probed via `viral-dev local-status`) would support a `format` parameter; wiring it through the adapter is left for a later step. Validation remains the only guardrail on a proposal. — assumed, revisit
85. **`dashboard.proposerEnabled` (default true) selects the proposer.** True wires the model-backed `OllamaProposer`; false keeps the `PlaceholderProposer`, so no proposals appear. Model, timeout and this flag are the only new keys in the dashboard config section. — assumed, revisit

## Chat ambiguous words and clarification

86. **A short in-code map of ambiguous spending words to candidate categories** lives in `src/dashboard/commands/ambiguity.ts`: coffee → Entertainment/Groceries/Spending, dinner/lunch → Entertainment/Groceries, drinks → Entertainment/Spending, gift → Personal/Spending, snacks → Groceries/Entertainment. Candidate names are filtered against the live category list at request time; names that are not real categories are dropped. With the current defaults only Entertainment and Groceries exist, so Spending and Personal are always dropped — which leaves "gift" with no candidates, so it never asks. — assumed, revisit
87. **The question rule (code, not model):** the model proposer runs as normal first; then, if the message contains an ambiguous word AND no existing category name appears in it (case-insensitive, whole-word), and the proposal is a spending add with a positive amount, no proposal is created. Instead a question "Coffee, €2.50. Which category?" is returned with the surviving candidates and an implied "Other…" (any valid existing category). The amount, note and date come from the model proposal; only the category is withheld. If the message names a category, or the model returned no proposal, nothing extra happens. — assumed, revisit
88. **Answering is a separate step that writes nothing.** `POST /api/chat/clarifications/:id/answer` takes a category (a candidate or any valid existing category), runs it through the existing validation, and on success turns the clarification into a normal pending proposal that then goes through the usual confirm. An invalid category is rejected with the existing category error. — assumed, revisit
89. **Remember-once:** a successful answer saves the exact word → chosen category id in `.viral/dashboard/chat-rules.json` (atomic write, sibling of the chat thread folder). The same exact word then proposes directly with the remembered category and is not asked again. Only the exact word is remembered. A clarification expires after the same 10 minutes as a proposal (derived on read); an expired or already-answered clarification returns 400, and an unknown id returns 404. — assumed, revisit

## Chat arithmetic (relative amounts in code)

90. **Relative amounts are computed in code, not by the model**, in `src/dashboard/commands/arithmetic.ts`. The model computes them unreliably (it returned 80 ÷ 4 = 12.50) and validation cannot catch a valid-but-wrong amount, so where a message states an arithmetic pattern the code evaluates it in integer cents and decides everything itself. (Superseded detail: see assumption 96 — arithmetic now runs *before* the model and the model is not called for these messages, so there is no model amount to "replace".) — assumed, revisit
91. **Recognised patterns (case-insensitive):** "divide X by N", "X / N", "X divided by N", "half of X" / "half X", "double X" / "double of X", "N percent of Y", "N% of Y". "that" / "that amount" / "the last amount" / "it" stand in for X. Division and percent round half-up to the cent; the working string shows the rounded value (e.g. "10 ÷ 3 = 3.33"). — assumed, revisit
92. **The reference ("that"/"it") is the last concrete amount in the thread** — the most recent number the user typed, or a confirmed proposal's amount, walking newest to oldest. The model's own output is never used as the reference, and a prior message that is itself a relative phrase is skipped so one guess cannot seed another. If the pattern is present but no reference exists yet, the chat asks for the number and makes no proposal. — assumed, revisit
93. **The code decides the action for a value, not the model** (replaces the earlier "override and logging" note). Because arithmetic runs before the model (assumption 96), there is no model amount to override or log. The code picks the action from the message: a Flexible category plus the word "target"/"budget" and a period → `set_budget_target`; a named spending/income category without a target word → `add_expense`/`add_income`; neither → the which-target question (assumption 97). — assumed, revisit
94. **"split X between N" is deliberately not calculated.** It returns a question, "Do you want your share of €X, or the total for everyone?", and makes no proposal — dividing silently would guess the user's intent. — assumed, revisit
95. **A value from arithmetic appends its working to the preview in brackets,** e.g. "Set Groceries weekly target to €20.00 (now €0.00) (80 ÷ 4 = 20)". Previews for non-arithmetic values are unchanged. — assumed, revisit

## Chat arithmetic runs before the model

96. **Arithmetic is evaluated in code before the model is called, and the model is not called for an arithmetic message.** The live model returns `{"action":"none"}` for a bare phrase like "divide that by 4", which previously lost the arithmetic entirely; running the patterns first in `ChatService.postMessage` fixes that. Non-arithmetic messages still go to the model exactly as before. — assumed, revisit
97. **A computed amount with no named target asks which target, rather than guessing.** The reply is the question "€X for which target?" with buttons "Groceries weekly target", "Groceries monthly target" and "Other…". "Other…" accepts any valid existing Flexible category and either period ("week"/"month"), typed as text and checked by the existing validation (so an invalid category or period returns the existing error). Answering it (`POST /api/chat/target-questions/:id/answer`) creates a normal pending `set_budget_target` proposal that goes through the usual confirm; the answer writes nothing. These questions expire after the same 10 minutes as proposals; an expired or unknown answer returns 400 or 404 like the existing routes. — assumed, revisit
98. **The default button is the target changed most recently in this thread, marked "(last changed)".** "Most recently changed" is read from the thread's confirmed `set_budget_target` proposals (newest `resolvedAt`). If it matches one of the two shown Groceries buttons, that button is the default; if no target has been changed in the thread, no default is marked. — assumed, revisit
99. **The bare-phrase rule applies to all four kinds** — "divide that by 4", "half of that", "double it", "10% of 250" — which all ask which target when no target is named. A named spending category keeps the expense behaviour ("half of 60 on groceries" still adds €30), and "split 60 between 3" keeps its share-or-total question. — assumed, revisit

## Organise v1 (`docs/design/organise-v1.md`)

### Step 1 — shared item model and store

100. **API and storage field names are snake_case** (`prepare_by`, `project_id`, `done_at`, …), exactly as the spec writes them, even though the older dashboard modules use camelCase. — assumed, revisit
101. **Every item stores every field of the shared model.** Fields that do not apply to its type are `null` (for example `priority` on a reminder). Sending a type-only field with a value for another type is rejected with 400. — assumed, revisit
102. **A note's title is optional.** Without one, the first line of its text (up to 200 characters) becomes the title, so the model rule "title 1 to 200" still holds. A note with neither title nor text returns 400. — assumed, revisit
103. **A project's name is its `title`**, limited to 1–100 characters instead of 200, and its description is its `notes`. A project cannot itself belong to a project. — assumed, revisit
104. **An item's type cannot change by editing (400).** Only inbox sort changes the type, as the spec describes. — assumed, revisit
105. **Defaults:**
    - Tasks: priority `normal`, status `open`.
    - Reminders: category `Other`, recurrence `none`, status `open`.
    - Projects: status `active`.
    - List items: the first status of their list.
    - `prepare_by` needs a `date` and must be on or before it; the same day is allowed. — assumed, revisit
106. **`done_at` is set when an item's status becomes its done status**: a task's or reminder's `done`, a project's `done`, or a list's last status. It is cleared when the item is reopened. Editing other fields of a done item keeps its original `done_at`. — assumed, revisit
107. **Deleting an item removes its id from every other item's `links`.** Deletion rules for projects and lists are set in their steps. — assumed, revisit
108. **`GET /api/organise/meta`** (not in the spec) returns the model's vocabularies (types, statuses, categories, recurrences, priorities). The browser UI uses it so it never duplicates them. — assumed, revisit
109. **Static serving was extended by one folder**, `/assets/ui/organise/<name>.js`, because the spec puts the UI under `src/dashboard/ui/organise/`. File names keep the same strict pattern. — assumed, revisit
110. **Navigation.** The Organise nav group (Overview, Tasks, Reminders, Notes and lists, Projects, Trackers) sits after Groceries. Gym and Viral tasks stay greyed out, and Settings stays pinned at the bottom. Organise pages without a UI yet appear greyed out until their step. The old greyed-out top-level "Projects" item is replaced by Organise > Projects. An item opens in the detail panel through `?item=<id>` in the address hash, so any page can open any item. — assumed, revisit

### Step 2 — inbox

111. **`GET /api/organise/inbox`** (not in the spec's route list, which only has POST) returns `{ count, items }`. The nav badge and the inbox panel use it. — assumed, revisit
112. **Sort forms use the API field names:** `date` is the task's due date, `project_id` is the project and `list_id` is the list. A note's form takes `text` (its body) and one optional `link`, as the spec lists. Fields that are not on the chosen target's form are rejected (400). The item keeps its id, `created_at`, its existing notes and links, and its title. Task and reminder forms may replace the title; note and list-item forms keep the captured text as the title. — assumed, revisit
113. **Sorting an item that is not in the inbox returns 400.** A failed sort changes nothing. — assumed, revisit
114. **The reminder sort form opens with today's date pre-filled.** A reminder needs a date, and the inbox never forces a decision before Sort is pressed. — assumed, revisit
115. **`GET /api/organise/lists` (read-only) arrives in this step** so the list-item sort target can offer lists. Creating and editing lists comes in step 5. — assumed, revisit

### Step 3 — tasks

116. **"Open" in the task groups means not done**, so `in_progress` tasks appear in Today, This week and Later alongside `open` ones. — assumed, revisit
117. **Order within a group:** due date (undated last), then priority (high, normal, low), then title. Done is ordered newest `done_at` first. — assumed, revisit
118. **Ticking every checklist entry does not complete the task**; completing is always an explicit step. Checklist edits send the whole list. Entries keep their ids, and new entries get one from the server. — assumed, revisit
119. **`GET /api/organise/tasks`** (not in the spec's route list) returns the four groups, accepting the same filters as `GET /api/organise/items`. The filters are `project_id`, `status`, and `from`/`to` (inclusive, on the item's date). A date range excludes undated items, and `from` after `to` returns 400. — assumed, revisit
120. **Module registry.** `src/dashboard/organise/modules/` holds one file per module, exporting `type`, `label`, `fields`, `statuses` and `actions` (`{ name, description, fieldSchema }`). The registry lists them, and `/api/organise/meta` exposes them under `modules`. Each step adds its own module. The actions are declarations only; nothing calls them. — assumed, revisit

### Step 4 — reminders

121. **Recurrence (the spec's own default, recorded as asked).** Completing a yearly or custom reminder marks that occurrence done and keeps it in Done. It then creates the next occurrence: same title, category, project, recurrence, interval, notes and links; date advanced (yearly: same month-day next year; custom: `interval_days` later); `prepare_by` kept the same number of days ahead; status open. Reopening a done occurrence does not remove the next one, and completing it again does not create a duplicate. — assumed, revisit
122. **29 February:** a yearly series started on 29 February falls on 28 February in non-leap years and returns to the 29th in leap years. To make this work, yearly reminders carry one internal field, `recurrence_anchor` ("MM-DD"). It is set by the server, cannot be set through the API, and is null for every other item. This is the only addition to the shared item model. — assumed, revisit
123. **prepare_by.**
    - A new Personal reminder (created or sorted from the inbox) without `prepare_by` gets 14 days before its date. Other categories get none.
    - **`prepare_days` (0 to 365) is accepted alongside `prepare_by`**, as "zero means none": 0 clears it, and n sets it n days before the date. Sending both returns 400.
    - Moving the date moves a 14-day default with it; a custom `prepare_by` stays where it is.
    - Switching a reminder to Personal adds the default if it has none. — assumed, revisit
124. **Calendar colours for Organise reminders:** Personal is pink (Personal), Bill is amber (Bills), and Study, Work, Health and Other are grey (Reminder). They enter the existing timeline as reminder entries with an optional `origin: "organise"`. That puts them on the calendar, in Next 7 days and in the dashboard Overview's Reminders panel, along with their grey "Prepare:" entries, without changing that code. Clicking one opens it under Organise > Reminders. — assumed, revisit
125. **The earlier dashboard Reminders page** (M6, `.viral/dashboard/reminders.json`) is neither deleted nor migrated. Its entry leaves the nav in favour of Organise > Reminders, but the page is still reachable at `#/reminders`, its reminders still show on the calendar, and clicking one still opens it. Merging the two stores is left for a later decision. — assumed, revisit
126. **`GET /api/organise/reminders`** (not in the spec's route list) returns Overdue, Upcoming and Done groups, with the same filters as items. — assumed, revisit

### Step 5 — notes and lists

127. **Presets** are named status sets: `default` (to do, doing, done), `books` (to read, reading, finished) and `films` (to watch, watching, watched); films is my addition as a second example. A list may instead take its own `statuses`: 1 to 10 names, each 1–40 characters, case-insensitively distinct, in order. **The last status counts as done.** Lists live in `lists.json`. — assumed, revisit
128. **Changing a list's statuses** (rename, reorder, add) is allowed, but a status still used by one of its rows cannot be removed (400). Afterwards each row's `done_at` follows the new last status: set if the row now sits on it, cleared if not. — assumed, revisit
129. **A list cannot be deleted while it has rows** (400 with the count). — assumed, revisit
130. **List rows are ordinary `list_item` items.** They are created and edited through `/api/organise/items`. A row starts at its list's first status and only accepts its list's statuses. — assumed, revisit

### Step 6 — projects

131. **Project deletion rule: refuse while in use.** Deleting a project that still has tasks, reminders, notes, list rows or trackers returns 400 with the counts. Unassign or delete those first. The spec allowed either refuse or unlink; refusing never changes other items behind your back. — assumed, revisit
132. **The project page** (`GET /api/organise/projects/:id`, an addition to the spec's routes) returns the project and five sections:
    - Tasks and Reminders: open first, then done, each by date then title.
    - Notes: newest first, since notes have no status.
    - Trackers.
    - Lists: the project's list rows, grouped by list, with rows not yet on the list's last status first.
    - "Open of total" counts every section except notes. — assumed, revisit
133. **Lists themselves do not belong to projects** (a list is a name and statuses only). The Lists section shows list rows whose `project_id` is the project. — assumed, revisit

### Step 7 — trackers

134. **Tracker weeks run Monday to Sunday and are not cut at month ends**, unlike the Finance budget weeks, because the spec states plain Monday-to-Sunday weeks for trackers. — assumed, revisit
135. **Fields.**
    - Name: 1–100 characters. Unit: up to 30 characters, may be empty.
    - Target: a number greater than 0, or null for no target. In the UI, clearing it or entering 0 removes the target.
    - Project: optional, and must exist.
    - Entry value: a number of 0 or more (0 is allowed). Entry date defaults to today. Note: up to 500 characters.
    - Totals are rounded to 6 decimals. Percent has one decimal. "Remaining" is never negative. — assumed, revisit
136. **History is the last 8 periods ending with the current one, oldest first.** It is computed on the fly; nothing is stored. — assumed, revisit
137. **Deleting a tracker deletes its entries.** Trackers and their entries share `trackers.json`, with entries stored apart from the tracker records as the spec requires. — assumed, revisit

### Step 8 — weekly review

138. **Window:** `end` (default today) and the 6 days before it, inclusive. `done_at` is a timestamp and is compared by its local calendar date on the server. — assumed, revisit
139. **"Slipped" uses the real today**, even with an explicit past `end`. Open tasks count if due in the window and before today; a task due today has not slipped yet. Open reminders count if dated anywhere in the window, including today. A reopened task has no `done_at`, so it does not appear under Done. — assumed, revisit
140. **Scaled targets are rounded to 2 decimals** after scaling. Weekly is × 1, monthly × 7 / 30.4375, yearly × 7 / 365.25. A tracker without a target shows its 7-day total alone. — assumed, revisit
141. **The review page is not in the left nav**, since the spec calls it an on-demand page. It opens from a link on the Organise overview, and at `#/organise-review`. Clicking a task or reminder in the review opens it in its own page. — assumed, revisit

### Step 9 — auto-suggest and rules

142. **A "pattern" is the signal that fired**: `date:<name>` (iso, d_mon, mon_d, weekday, today, tomorrow, on_the_nth) or `verb:<word>`. Counts and muting are kept per pattern, never per text. — assumed, revisit
143. **Dates a suggestion pre-fills.**
    - "d Mon" and "Mon d" mean the next such day on or after today, so "1 Oct" said on 14 October means next year. A weekday name is its next occurrence on or after today, so "Wednesday" said on a Wednesday is today. "On the Nth" is this month if it is still to come, otherwise the next month that has that day.
    - Only full weekday names count. "Mon" is not used for Monday, to avoid clashing with month abbreviations.
    - When several date patterns match, the first in this order wins: iso, d_mon, mon_d, today, tomorrow, on_the_nth, weekday. — assumed, revisit
144. **The verb signal is the first word only**, lower-cased with punctuation removed ("Buy, stamps" counts; "please buy stamps" does not). — assumed, revisit
145. **Muting.** "Three dismissals in a row" counts dismissals of one pattern across all items since its last Accept; an Accept resets the run. A dismissed chip is also hidden for that one item. Unmuting resets the run. — assumed, revisit
146. **Accept** (`POST /api/organise/suggest/:id/accept` with `{ pattern }`; `:id` is the inbox item) records the accept and returns `{ type, prefill }`. It never changes the item: the UI opens the sort form on that type with the date pre-filled, and nothing is saved until Save. — assumed, revisit
147. **For unmute, the route's `:id` is the pattern itself** (`POST /api/organise/suggest/verb%3Abuy/unmute`), because muting is per pattern and the spec gives all three suggest routes an `:id`. Unmuting a pattern that is not muted returns 404. — assumed, revisit
148. **Rules live in `rules.json`:** the verb list (editable; single words of 1–30 letters, lower-cased and de-duplicated, at most 100), on/off flags per date pattern, per-pattern counts, and per-item dismissals. The settings appear in a new "Organise suggestions" section on the existing Settings page. — assumed, revisit

### Step 10 — search, filters, Today strip, export, Overview panels

149. **Search** (`GET /api/organise/search?q=`) is a case-insensitive substring match on title, notes, checklist text and the item's project name; a project also matches on its own name. Results are grouped by type and sorted by title. An empty `q` returns nothing; more than 200 characters returns 400. It runs when you press Enter in the search box. — assumed, revisit
150. **Filters per subpanel**, where the field exists:
    - Tasks and Reminders: project, status and date range.
    - Notes: project and date range, since notes have no status.
    - List rows: project, the list's own statuses, and date range.
    - Projects: status.
    - Trackers: project only. Trackers have no status or date of their own; their entries are dated. — assumed, revisit
151. **The Today strip lists a reminder under "Prepare" only while its date is still to come.** That is: open, `prepare_by` today or earlier, date after today. A reminder dated today or overdue appears once, under Reminders. — assumed, revisit
152. **No Finance CSV export exists on `main`,** so "the same CSV style as Finance" was implemented exactly as the spec spells it out: a UTF-8 byte-order mark, a header row, every field quoted with quotes doubled, and CRLF line ends. The file has one row per Organise item; trackers and entries are not included. Text fields that start with `=`, `+`, `-` or `@` get a leading `'` so a spreadsheet does not run them as formulas. The HTTP layer gained a small `RawResponse` type so a route can return a non-JSON body. — assumed, revisit
153. **Overview panels come from a UI panel registry** (`src/dashboard/ui/organise/panels.ts`, one file per panel). The Overview only iterates it, so adding a module's panel never edits the Overview. The panels read `GET /api/organise/overview` (an addition):
    - Tasks: open, due this week (today to day 6), overdue.
    - Reminders: the next 30 days with "Prepare:" entries, first 8 shown.
    - Notes and lists: counts.
    - Trackers: current progress.
    - Weekly review: a link.
    - The step 1 "items by type" list and quick-create were removed from the Overview, since capture is the inbox. — assumed, revisit

## Budget table

154. **The Finance > Budget tab is one table per category**, replacing the old "Targets" table and the separate "This week" / "This month" panels (which listed the same flexible categories twice). Columns: Category, Monthly limit (editable with − and +), Spent this month, Left, Status. — assumed, revisit
155. **Status uses `budgetStatus(limitCents, spentCents)` in `src/dashboard/budget.ts`:** spending at or under the limit is "OK"; above it is "Over by €X" in the warning colour; a limit of zero or less is "no limit", and that row shows only the spent amount (Left and Status show "—"). Exactly at the limit counts as OK, not over. — assumed, revisit
156. **Weekly limits stay in the data model and are never deleted here; the weekly column is shown only when at least one category has a weekly target above zero.** With the current data every weekly target is 0, so the column is hidden; set any weekly target and it appears (editable with − and +, same as monthly). — assumed, revisit
157. **The totals row is kept and relabelled** from "Flexible this month" to "Total spent of total limits": the sum of monthly spending over the sum of monthly limits, with the amount left or over. — assumed, revisit
158. **"Flexible" is shown as "Expense" everywhere in Finance** (type column, filter chip, category groups, the type dropdown); the stored category kind stays `flexible`, so no data is migrated. "Income" is unchanged. — assumed, revisit
159. **"Fixed" is removed from the category type dropdown only.** New categories can be Expense or Income. A category already stored as `fixed` still shows a "Fixed" option while it is fixed (so its kind is not silently changed), and pre-existing fixed categories still appear in the transaction category picker; committed-bill counting is unchanged. With the current data no category is fixed. — assumed, revisit
160. **The committed-bills summary is kept on the Budget tab**, below the table ("Committed bills this month"), because it is distinct from the per-category limit table and the design commits fixed bills for the month. It is not a duplicate of the per-category rows. — assumed, revisit
161. **The Overview budget is left exactly as it is** (read-only, still using the week/month views); only the Finance > Budget tab changed. — assumed, revisit

## Weekly allowance

(The brief asked these to start at 161, but 161 was already used by the one-table budget change above, so they continue from 162.)

162. **The weekly allowance is calculated from the monthly limit, not stored.** A day's rate is that month's monthly limit ÷ the number of days in that calendar month, distributed so a month's days sum to its limit exactly (the first `limit mod days` days get one extra cent). A Monday-to-Sunday week's allowance is the sum of its seven daily rates. Weekly figures are recomputed on every request from the monthly limits and the transactions; only the monthly limits and the transactions are stored. — assumed, revisit
163. **Weeks are not reset at the month end (no carry-over logic).** A week that crosses into the next month uses each day's own month rate, so a boundary week mixes the two months' daily rates. This differs from the Overview's "This week", which still uses the older month-cut, prorated weekly target. — assumed, revisit
164. **A month with no saved limit falls back to the most recent saved limit (else the earliest) and the week is marked "estimated".** In the app every category has a single stored monthly limit applied to every month, so this fallback never triggers there; it exists for the shared calculation and is covered by tests. — assumed, revisit
165. **A typed weekly target is an optional override that replaces the calculated default for that category's week.** It reuses the existing stored `weeklyCents` field: greater than zero means an override, zero means use the calculated default. In the Budget table the "This week (allowance)" cell shows the effective value and doubles as the override input (typing stores `weeklyCents`, zero clears it); an overridden row is tagged "set" and an estimated one "est.". — assumed, revisit

## Spread over week

166. **Each category has a `spreadWeekly` flag (default true).** It is stored on the category record; a stored category without the field is read as true, so nothing changes until the owner switches one off. New categories default to true. — assumed, revisit
167. **`spreadWeekly = false` removes the category from every weekly figure** — the weekly allowance, the weekly spent, and the weekly totals — while leaving its monthly figures (limit, spent, left, status) untouched. In the Budget table such a row shows "—" in the "This week (spread categories)" and "Spent this week" columns and keeps its monthly cells; the weekly total and its column are labelled to show they cover spread categories only. — assumed, revisit
168. **The "Spread over week" toggle is shown only for Expense and Income categories** on the Categories tab (a Fixed category shows "—", since fixed categories never spread and are not part of the weekly calculation anyway). — assumed, revisit

## Spread default

169. **`spreadWeekly` now defaults to off, not on.** A category with no stored `spreadWeekly`, and every new category, counts as false; only an explicit true turns it on. Existing categories are therefore off until the owner switches them on, so the weekly view starts empty. The seed `defaultCategories` are all off. The validator accepts `spreadWeekly` as an optional boolean on both category create and update (the earlier "Unknown field(s): spreadWeekly" error came from an older running build; both validators already allow it). — assumed, revisit

## Overview weekly

170. **Overview's "This week" now uses the same daily-rate weekly allowance as the Budget tab** (served as `weekly` on `/api/overview`, computed by `weeklyAllowanceBudget`), so the two always agree for a given category and date. Only categories with `spreadWeekly = true` appear in it; a category that is off does not appear in the week view at all, and the weekly total covers spread categories only. The "This month" view still lists every category. — assumed, revisit
171. **Overview label and content changes:** "Flexible this week" → "Total this week", "Flexible this month" → "Total this month", "Flexible spending" → "Expenses". The "Committed bills"/"No fixed bills this month" line is removed from both the Overview month view and the Budget tab, since Fixed is no longer offered. Layout, colours and controls are otherwise unchanged, and the Overview stays read-only. — assumed, revisit

## Calendar v2 data model

172. **The model is a self-contained module** in `src/dashboard/calendar/` with its own store at `.viral/calendar/store.json`, written through the existing atomic `JsonDocumentStore`. Phase 1 wires it to no screen or route. — assumed, revisit
173. **Monthly and yearly occurrences clamp an anchor day of 29–31 to the last valid day of the target month** (the 31st becomes 30 April or 28/29 February; 29 Feb becomes 28 Feb in a common year), keeping the original anchor day so a longer month restores it. This follows the existing 29-Feb rule (assumption 122). — assumed, revisit
174. **Recurrence is stored as `{ freq, anchor, until, skips }`.** `anchor` defaults to the item's date. "This occurrence" delete appends to `skips` (no trash entry); "this and all future" sets `until` to the day before the cut date and trashes the removed tail as a **new series** (new id, reason "series"); "entire series" trashes the whole item. A recurring delete with no scope is refused. — assumed, revisit
175. **Reminder times are wall-clock `{ date, time }`, computed only (nothing is sent).** A timed item fires at its own time; an all-day item fires at `settings.allDayReminderTime` (default 09:00); both fire on (occurrence − lead days). Converting to an absolute instant with the item's time zone is left to a later phase; `timeZone` defaults to `"UTC"` when not supplied. — assumed, revisit
176. **Lead-time inheritance:** the item's `leadTimes` wins when set — even an empty list, which silences reminders — otherwise the category's `defaultLeadTimes`, otherwise none. An override replaces the default and never adds to it. — assumed, revisit
177. **Trash purge runs at the start of every operation** (treated as "on load"); an entry expires at `deletedAt + settings.trashDays` (7 days). Restore removes the trash entry and puts the item back; a restored "future" tail returns as its own series. — assumed, revisit
178. **Undo keeps an in-memory snapshot** of `items`, `trash` and `doneLog` taken before the last delete or complete, reversible for 10 seconds; a newer delete/complete replaces it and a restart clears it. — assumed, revisit
179. **Completing a non-recurring task sets its status to done; a recurring completion only writes a done-log entry** (one per occurrence) and leaves the series open. — assumed, revisit
180. **Today's list** = open tasks whose `dueDate ?? plannedDate ?? date` is on or before today; those strictly before today are flagged overdue (carry-over). — assumed, revisit
181. **Category colour is null in phase 1** (the Google event-colour palette is wired at phase 5). A subcategory must belong to its parent category; an item with no category can have no subcategory; changing an item's category clears its subcategory. — assumed, revisit

## Calendar v2 Google connection

182. **The default time zone is Europe/Ljubljana, stored in settings and user-changeable** (`settings.timeZone`). New items default to it; each item still keeps its own zone. This supersedes the phase-1 `"UTC"` default noted in assumption 175. — assumed, revisit
183. **Wall-clock → exact-instant conversion uses the platform IANA database via `Intl`, with a two-pass settle for daylight-saving boundaries.** A nonexistent spring-forward time resolves by the offset implied at the instant; an ambiguous autumn time resolves to the first (pre-change) occurrence. Verified on the 2027 changes (28 Mar forward, 31 Oct back). — assumed, revisit
184. **Read-only sign-in only (`calendar.readonly`), installed-app loopback flow.** The loopback redirect uses `http://127.0.0.1:<port>` (not `localhost`, per Google's firewall note) with PKCE S256. The client JSON is read from `.viral/calendar/client_secret.json` (the `installed` block); the single refresh token is stored at `.viral/calendar/google-token.json` and overwrites any previous one. Tokens are never logged. — assumed, revisit
185. **Testing-mode refresh tokens expire after 7 days** (Google rule, confirmed). On any refresh failure the app surfaces "Reconnect Google" and stops — a single attempt, no retry loop. — assumed, revisit
186. **Disconnect deletes the stored token file and makes a best-effort revoke call** to `https://oauth2.googleapis.com/revoke`; it never errors if the token is already gone. The app stores exactly one token and does not track Google's 100-tokens-per-account-per-client limit (a new sign-in silently invalidates the oldest at Google's end). — assumed, revisit
187. **A calendar is "writable" when its access role is `owner` or `writer`; `reader` and `freeBusyReader` are read-only.** Nothing writes in phase 2; the flag is kept for phase 5. — assumed, revisit
188. **The connection lives on a temporary page `#/calendar-connect`** (status, Connect/Reconnect, Disconnect, calendar list), to be replaced in phase 4. The Connect action runs the loopback sign-in server-side and can block for up to five minutes while the user signs in — acceptable for this throwaway page. — assumed, revisit

## Calendar v2 read-only sync

189. **The sync window is 30 days back to 365 days ahead, recomputed from the clock at every sync** (`timeMin`/`timeMax` on a full fetch). Events outside the window are not fetched. — assumed, revisit
190. **Events are fetched with `singleEvents=true` and `showDeleted=true`**, so recurring events arrive as individual instances (no recurrence logic in the sync) and cancellations are visible. Each instance keeps its own Google event id. — assumed, revisit
191. **Sync tokens per calendar:** the first sync stores Google's `nextSyncToken`; later syncs send it and receive only changes (Google then ignores the time window, so it is not sent with a token). A `410 Gone` discards that calendar's token and does one full re-fetch **for that calendar only**, counted as a full resync in the result line. Other calendars are unaffected. — assumed, revisit
192. **Events are stored in `.viral/calendar/events.json`** via the atomic `JsonDocumentStore`, separate from the data-model store. Each event keeps `calendarId`, Google event id, title, start/end, all-day flag, time zone, status and the calendar's colour. **Timed events** keep Google's RFC3339 instant and offset and gain a local wall clock derived in the settings zone (assumption 182); **all-day events** keep dates only, with Google's exclusive end date stored as the inclusive last day. **Cancelled events are removed**, never stored. — assumed, revisit
193. **A calendar's read-only flag is derived from its access role** (owner/writer = writable; everything else, including holidays and shared calendars, read-only) and stored per calendar. No code path writes to Google in this phase. — assumed, revisit
194. **One sync runs on dashboard startup when a connection exists, plus the "Sync now" button; there is no background timer.** The startup sync is silent when not connected and never fatal. The result line reads `Synced N calendars: X events new or changed, Y removed, Z full resyncs.`, with failed calendars named in plain words (no raw error bodies) and a refused sign-in reported as `Reconnect Google.` with no retry loop. `N` counts calendars that synced without failure. — assumed, revisit
195. **The calendar's colour is taken from the calendar-list entry's `backgroundColor`** (null when Google gives none); the app-owned category colour palette is still deferred to phase 5. — assumed, revisit

## Calendar v2 Organise replacement

196. **Migration id and record.** A single migration, id `organise-v1`, recorded in the new store's `migrations` array (added to `CalendarDocument`). It runs at dashboard startup, at most once (the id gate), is safe to re-run, and never crashes the dashboard. — assumed, revisit
197. **Migration sources and order.** Old dashboard reminders (`.viral/dashboard/reminders.json`) and old Organise items (`.viral/dashboard/organise/items.json`) are read; of the Organise items, only `type: task` and `type: reminder` become new items. The new items are saved and the migration recorded **before** any source file is touched; then each source is renamed to `*.migrated` (never deleted). A missing source is skipped. — assumed, revisit
198. **Migration mapping.** Reminders map to new `reminder` items, tasks to `task` items, keeping title and date. Old data is date-only, so an item is **all-day with no time** unless the record carries an `HH:MM` `time`, which is then kept (timed). `done`/`done_at` maps to status `done`; task `priority` is kept when it is low/normal/high, else `normal`. **Category is always left empty** — the old categories do not map onto the new seven. An Organise task/reminder with no date uses the migration day; one with no title is exported, not imported. — assumed, revisit
199. **Exported remainder.** Every other old Organise item (notes, lists, projects, trackers, …) is written verbatim to `.viral/calendar/exported-old-organise.json` (`{ migratedAt, items }`) and **not** imported. — assumed, revisit
200. **The seven default categories** (Study, Work, Admin, Home, Health, People, Personal) are seeded into the store the first time the categories endpoint is called (only when none exist) and offered as a fixed dropdown. Category management arrives in phase 7. — assumed, revisit
201. **New Organise routes live under `/api/calendar/*`** (items CRUD + complete, `view` for day/week/month, `today`, `overview`, `search`, `export.csv`, `categories`, `settings`, `prefs`), backed by the phase-1 `CalendarService` and the phase-3 events store. The old `/api/organise/*` routes and the old `organise/*` UI stay in place but are unreachable from the nav; phase 8 removes them. — assumed, revisit
202. **Views merge app items and Google events.** Items are expanded through the recurrence helper within the range; a read-only calendar's events are flagged `dimmed` and carry the calendar name. The month view marks out-of-month cells. The Today strip lists today's items and events and, separately, open tasks whose effective date (`dueDate ?? plannedDate ?? date`) is before today (carry-over). — assumed, revisit
203. **Per-calendar display prefs** (`highlight`, `hidden`) are stored in the events document under `prefs` (owned by the app, never sent to Google, preserved across syncs). `hidden` drops a calendar's events from the views; `highlight` only flags them. Neither ever changes the stored events. Settings shows the calendar list with Show (hidden) and Highlight toggles. — assumed, revisit
204. **Search and export, pointed at the new store.** Search is a case-insensitive title match over the new items; export is a CSV of every item (kind, title, date, time, all-day, due/planned dates, priority, status, category). — assumed, revisit
205. **Sidebar.** Organise now holds Overview, Calendar, Tasks, Reminders, Search, Export, Settings. Notes and lists, Projects, Trackers, Weekly review, Inbox, Auto-suggest/rules and the temporary Calendar setup page are removed from the nav; Gym and Viral tasks are unchanged. The old Inbox badge is removed. The Calendar setup content moved into Organise → Settings. — assumed, revisit

## Calendar v2 two-way sync

206. **Scopes.** Sign-in now requests `calendar.readonly` + `calendar.events`. The token's granted scope is stored; `hasWriteScope()` is true only when it includes `calendar.events`. Old read-only tokens show "Reconnect Google" for writes and nothing is pushed until the new scope is confirmed. — assumed, revisit
207. **Target calendar rule.** Writes go only to the chosen writable calendar, stored as `writeCalendarId` in events.json. The chooser lists only writable (owner/writer) calendars. When unset, the default is a writable calendar named exactly "Viral test" if one exists, otherwise nothing — **never the primary by default**. `resolveTarget` refuses a chosen calendar that is read-only or unknown, and the reconciler writes nowhere when there is no usable target. — assumed, revisit
208. **What is pushed.** Only timed (has a time, not all-day), non-recurring items. All-day, recurring and untimed items stay in the app. Start is the item's wall clock + zone converted to an exact instant; **end is start + 30 minutes** (the app has no per-item end time yet). — assumed, revisit
209. **Link table and rebuild.** `.viral/calendar/links.json` stores, per item: Google event id, calendar id, last known Google `updated`, last pushed app `updated`, and a pending-delete flag. The item id and category id are also written to the event's private extended properties (`viralItemId`, `viralCategoryId`) so links rebuild if the file is lost. Items are **never** matched by title or time. — assumed, revisit
210. **Colours.** The event colour palette is read at runtime from `GET /calendar/v3/colors` (never hardcoded). Each category stores one `colorId` (editable in Settings); pushed events carry their category's colour, uncategorised items get Google's default. **Google owns the colour only if the user changes it in Google; the next push overwrites it.** — assumed, revisit
211. **Reminders.** An item's lead times (its own, else the category default) become `reminders.overrides` (method "popup"), with `useDefault:false` so only these apply. Google's limits (confirmed from https://developers.google.com/calendar/api/v3/reference/events): at most **5** overrides per event, each `minutes` in **0–40320** (4 weeks). If an item has more than 5 lead times, the **first 5** are kept; each is clamped to 40320 minutes. — assumed, revisit
212. **Conflict rule.** App and Google changes to a linked item are reconciled on sync. If both changed since the last sync, the **newer `updated` wins** and the losing version is appended to `.viral/calendar/conflicts.json` (`loser: "app" | "google"`); phase 6 adds the trash/restore screen for it. If only one side changed, that side is applied. — assumed, revisit
213. **Deletes and Google-created events.** Deletes are **not** pushed in this phase: an app delete leaves the Google event alone and marks the link `pendingDelete` (phase 6 does delete sync through trash). An event created in Google on the target calendar is pulled in as an app item **only if timed and non-recurring** (kind "reminder"); otherwise ignored. A pulled event updates only app-stored fields (title, date, time, zone, category). — assumed, revisit
214. **Sync does both directions.** "Sync now" (and the startup sync) first runs the read-only pull of every calendar, then the two-way reconcile of the target. The result line reads `Pushed N, updated N, pulled N, conflicts N, pending deletes N.`, with failed items named in plain words; a missing write scope reports "Reconnect Google to grant write access" and no target reports that nothing was pushed. — assumed, revisit

## Calendar v2 naming and deadlines

215. **Display names only.** The user sees "Deadline" (stored kind `task`) and "Event" (stored kind `reminder`). The stored kinds are unchanged and **no stored data is renamed**; a shared `kindLabel` helper maps them for the sidebar, lists, Today strip, overviews, search tag and the CSV export (the kind column header becomes "type" with Deadline/Event). — assumed, revisit
216. **Deadline form = one due date + optional time.** The due/planned range is replaced by a single due date stored in `date`/`dueDate` (plannedDate cleared). With a time the deadline is timed; without a time it is all-day on its due date. Any stored date range is collapsed once at startup (migration `deadline-range-v1`, recorded in the store, idempotent) by taking the **range's start** (earliest of plannedDate/dueDate/date) as the single due date, and an untimed deadline is flagged all-day; changed items get a fresh `updated` so they re-sync. — assumed, revisit
217. **Deadlines push (timed or all-day).** Deadlines are pushed to the writable target calendar using the same two-way rules as Events — timed as a timed event, untimed as an all-day event (Google's exclusive end date is the day after). All-day **Events** still stay in the app; recurring items never push. — assumed, revisit
218. **Completion title.** Ticking a deadline off sets status done and the next push sets the Google event title to `✓ Done: <title>` (colour unchanged); un-ticking removes the prefix; renaming while done keeps it; there is never a double prefix. A Google-side title edit follows the normal newer-wins rule. The prefix is derived from status in `eventSummary`, so it is applied on every push of a done deadline. — assumed, revisit
219. **Other-calendar label.** In the calendar and overview views, Google events are labelled "from &lt;calendar name&gt;"; holiday and read-only events keep their dimmed style. — assumed, revisit
220. **Ticking works on any date, and un-ticking reopens.** The tick control toggles and is never disabled or gated by the due date — overdue, today and future deadlines all tick the same way. Un-ticking (`reopenItem` / `POST …/reopen`) sets status back to open and clears the item's done-log; because the Google title is derived from status, the next push drops the "✓ Done: " prefix on un-tick and re-adds it on tick (one prefix at each step, never two), colour unchanged. — assumed, revisit

## Calendar v2 trash and deletes

221. **Deletes go to a Deleted list first.** Deleting a deadline or event moves it to trash (it does not vanish); entries wait `settings.trashDays` (7 days), then purge automatically — a local sweep at startup and hourly (`purgeExpired`, which never calls Google) and lazily on every store operation. Each entry records its reason (app, series, conflict). The Deleted screen (#/organise-trash) offers Restore and Delete now per entry. — assumed, revisit
222. **An app delete is not pushed until purge.** On delete the link is marked pending and the Google event is left in place; only once the item is fully purged (gone from items and trash) does the next sync delete the event from the **writable target** (owner/writer) calendar. Read-only calendars are never linked and never touched. Restoring before purge clears pending and keeps the event; restoring after the link is gone re-inserts the event on the next sync. "Delete now" removes the trash entry immediately and the event is deleted on the next sync. — assumed, revisit
223. **Deletes from Google.** A linked target event deleted in Google (seen as `status: "cancelled"` with showDeleted) moves the app item to the Deleted list with reason **app** (an app-side record, not a Google-side one) rather than vanishing, and the link is removed; the event is not re-deleted. Read-only calendars are display-only and ignored. — assumed, revisit
224. **Conflict losers are restorable.** When newer-wins resolves a conflict, the losing version is also copied to the Deleted list with reason **conflict** (the Google loser reconstructed from the event's fields; the app loser as its snapshot), while `conflicts.json` stays the authoritative record. — assumed, revisit
225. **The sync line adds delete counts.** The two-way result line is `Pushed N, updated N, pulled N, conflicts N, pending deletes N, deleted N, trashed from Google N.` — `deleted` = Google events removed after purge; `trashed from Google` = app items moved to the Deleted list because Google deleted their event. — assumed, revisit

## Calendar v2 link integrity

226. **An app-pushed event is never shown twice.** The read-only sync stores the writable target calendar's own events (including ones the app pushed) in events.json; the views must not render those alongside their app item. A stored event is flagged `appOwned` when it carries our `viralItemId`, and app-owned events are left out of the calendar/overview/Today/7-day views — they appear only as their app item. As a second guard (for an event whose private extended properties were stripped by a client), the view routes also exclude any event whose id is linked in links.json. The two-way reconciler itself was verified not to create a duplicate app item on a colour-only change: the link is matched by item id, the pull path updates the existing item, and the Google-created-event pass skips anything that is linked or carries our id. The newer-wins rule and all per-field link behaviour are unchanged. — assumed, revisit

## Calendar v2 categories

227. **Default categories seed only on a fresh store.** The seven defaults (Study, Work, Admin, Home, Health, People, Personal) are seeded with initial subcategories and default lead times only when the store has no categories (`seedDefaultCategoriesIfEmpty`); existing categories are never changed. Subcategory seeds: Study [Exams, Coursework, Reading]; Work [Meetings, Deadlines, Admin]; Admin [Bills, Appointments, Renewals]; Home [Chores, Maintenance, Shopping]; Health [Appointments, Medication, Fitness]; People [Family, Friends, Birthdays]; Personal [Hobbies, Travel, Finance]. Default lead times: 1 day for most, [1, 7] for Admin and People. The user edits all of these freely. — assumed, revisit
228. **Management lives on a Categories screen** (#/organise-categories): create/rename/delete categories and subcategories, edit default lead times, with per-category/subcategory item counts. Colour stays in Settings. — assumed, revisit
229. **Move-before-delete.** Deleting a category or subcategory that still has items requires a target — another category/subcategory, or "Unfiled" (categoryId null) — supplied as a `move` body on the DELETE; nothing is deleted until the move is confirmed. Moved items only change their category/subcategory (and `updated`), so they keep their Google link and are patched to the same event on the next sync, never re-inserted. — assumed, revisit
230. **Create from a category.** The add forms start from a category and then a dependent subcategory. Kind (Event/Deadline) is chosen by the screen (Events = reminder, Deadlines = task). A category's default lead times apply to **Events only**: an Event created in a category with no explicit lead times inherits the category default, while a Deadline is created with `leadTimes: []` so it carries no category reminders. Stored kinds stay "reminder"/"task"; no data is migrated. — assumed, revisit

## Category colours from Google (categories-colours-v2)

231. **Migration `categories-colours-v2`** sets Study to Blueberry (9) and Personal to Tangerine (6), matched by exact category name and whatever their current colour. It changes no other category, item, link or Google event, and is recorded in the store so it runs once. Google's colour follows only on each item's next push. — assumed, revisit
232. **`colorId` is read only for events on the writable target calendar** and stored on the event (`StoredEvent.colorId`; null means the calendar's default colour). Events on read-only calendars (holidays, subscribed, shared work) keep no colour and are never sorted. — assumed, revisit
233. **Sorting applies only to Google-created events on the target** (no `viralItemId`). Exactly one category with that colour sorts the event into it. No match (including the default colour, with no `colorId`) or several matches leaves the category empty and sets `needsCategory` on the app item. Nothing is guessed, and sorting never writes to Google. — assumed, revisit
234. **Newer wins for a linked Google-created event.** A Google colour change moves the event only when the event's `updated` time is later than the app item's `updated` time; this uses the item's whole-item timestamp, as the sync already does for other fields, because categories have no per-field timestamp. An uncategorised item is always sorted. The last colour seen is kept on the link (`googleColorId`). A link written before this change has none, so its event is checked once. — assumed, revisit
235. **An event the app pushed (carrying `viralItemId`) keeps its category**, because its colour came from the category. A Google-created event becomes app-pushed once the app pushes an edit to it. Pulling a Google edit no longer clears a Google-created event's category; before this change, `applyPull` set it from the missing `viralCategoryId`, which wiped it. — assumed, revisit
236. **"Pick category"** appears on the Organise Overview (a "Needs category" card) and on Deadlines and Events rows. Picking saves the category and clears `needsCategory` in the app only; the Google colour follows the category on the next push. — assumed, revisit

## Colour sort extended to every calendar (categories-sort-all-v1)

237. **`colorId` is now read for every calendar the app syncs** (supersedes 232), not just the writable target. `StoredEvent.colorId` is set on events from read-only calendars (primary, Family, holidays) too; null still means the calendar's default colour. — assumed, revisit
238. **Events are sorted into a category on the event itself**, not by turning them into app items. `StoredEvent` gains `categoryId`, `needsCategory` and `manualCategory`. The sync (every calendar) and the `categories-sort-all-v1` migration (a one-time re-sort of events already stored) both use `applyEventColour`: one matching category sorts the event; no match or several leaves it uncategorised and sets `needsCategory`; an app-pushed event (`appOwned`) is never sorted; nothing is written to Google. This widens 233 beyond the target, and the item-based sort in `twoway.ts` (233–235) is unchanged for the target's linked items. — assumed, revisit
239. **A category set by hand is tracked by `manualCategory` on the event and never overwritten by a re-sort**, across both an incremental re-sync (carried by calendar+event id even though the parser rebuilds the event) and the migration. There is no UI to set it by hand yet in this change; the flag and its protection exist for when one is added. — assumed, revisit
