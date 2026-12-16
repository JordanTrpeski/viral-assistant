// Runs the calendar store's one-off migrations at dashboard startup, in order, each isolated so one failure never
// skips the rest, and logs exactly one line per migration — including "already applied" — so the startup output
// always confirms every migration was considered. Pure orchestration over the migration objects; tests build them
// against temp stores. See docs/design/calendar-v2.md and docs/build/phases.md.
import type {
  CategoryColoursV2Migration, CategoryDefaultsMigration, ColourSortAllMigration, DeadlineCategoriesMigration, DeadlineRangeMigration, OrganiseMigration
} from "./migrate.js";

/** One migration as the runner sees it: its recorded id and a run() reporting whether it was already done and what it did. */
export interface StartupMigration {
  name: string;
  run(): Promise<{ alreadyDone: boolean; summary: string }>;
}

/** Sink for the runner's lines; cli.ts passes console, tests capture into arrays. */
export interface MigrationLog {
  info(line: string): void;
  error(line: string): void;
}

export interface MigrationOutcome {
  name: string;
  status: "applied" | "already" | "failed";
}

/** The calendar store's migrations in dependency order, adapted to a uniform {alreadyDone, summary} shape. */
export function calendarStartupMigrations(migrations: {
  organise: OrganiseMigration;
  deadline: DeadlineRangeMigration;
  categoryDefaults: CategoryDefaultsMigration;
  categoryColoursV2: CategoryColoursV2Migration;
  colourSortAll: ColourSortAllMigration;
  deadlineCategories: DeadlineCategoriesMigration;
}): StartupMigration[] {
  return [
    { name: "organise-v1", run: async () => { const r = await migrations.organise.run(); return { alreadyDone: r.alreadyDone, summary: `migrated ${r.reminders} reminders, ${r.tasks} tasks, ${r.exported} exported` }; } },
    { name: "deadline-range-v1", run: async () => { const r = await migrations.deadline.run(); return { alreadyDone: r.alreadyDone, summary: `collapsed ${r.touched} deadline date range(s)` }; } },
    { name: "categories-defaults-v1", run: async () => { const r = await migrations.categoryDefaults.run(); return { alreadyDone: r.alreadyDone, summary: `added ${r.addedSubcategories} General subcategories, set ${r.setColours} colours` }; } },
    { name: "categories-colours-v2", run: async () => { const r = await migrations.categoryColoursV2.run(); return { alreadyDone: r.alreadyDone, summary: r.changes.length ? r.changes.map((change) => `${change.name} ${change.from ?? "default"} → ${change.to}`).join(", ") : "no change needed" }; } },
    { name: "categories-sort-all-v1", run: async () => { const r = await migrations.colourSortAll.run(); return { alreadyDone: r.alreadyDone, summary: `sorted ${r.sorted}, needs category ${r.needsCategory}, manual kept ${r.manual}` }; } },
    { name: "categories-deadlines-v1", run: async () => { const r = await migrations.deadlineCategories.run(); return { alreadyDone: r.alreadyDone, summary: `sorted ${r.sorted}, needs category ${r.needsCategory}` }; } }
  ];
}

/**
 * Runs each migration in order, isolated: a migration that throws is logged and the rest still run (so a failure in
 * an early migration can never silently skip a later one). Logs exactly one line per migration — the change summary
 * when it ran, "already applied" when it was recorded before, or a failure line — so startup output always shows
 * every migration. Never throws. Returns the per-migration outcomes (for tests and callers).
 */
export async function runCalendarMigrations(migrations: StartupMigration[], log: MigrationLog): Promise<MigrationOutcome[]> {
  const outcomes: MigrationOutcome[] = [];
  for (const migration of migrations) {
    try {
      const result = await migration.run();
      log.info(`[calendar] ${migration.name}: ${result.alreadyDone ? "already applied" : result.summary}`);
      outcomes.push({ name: migration.name, status: result.alreadyDone ? "already" : "applied" });
    } catch (error) {
      log.error(`[calendar] ${migration.name} failed: ${(error as Error).message}`);
      outcomes.push({ name: migration.name, status: "failed" });
    }
  }
  return outcomes;
}
