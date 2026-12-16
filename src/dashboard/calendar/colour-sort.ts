// Sorting Google-created events into categories by their Google event colour (colorId). Pure: no I/O.
// Exactly one category with that colour → that category. None, or more than one → no category, and the item is
// marked "needs category" so the owner picks; nothing is guessed. Category colours are Google colour id strings.
import type { Category } from "./model.js";
import type { StoredEvent } from "./events.js";

export interface ColourSort {
  categoryId: string | null;
  needsCategory: boolean;
  outcome: "sorted" | "no-match" | "ambiguous";
}

/** The event's own Google colour id, or null when it uses its calendar's default colour. */
export function colourIdOf(raw: Record<string, unknown>): string | null {
  return typeof raw.colorId === "string" && raw.colorId !== "" ? raw.colorId : null;
}

export function sortByColour(colorId: string | null, categories: readonly Pick<Category, "id" | "colour">[]): ColourSort {
  const matches = colorId === null ? [] : categories.filter((category) => category.colour === colorId);
  if (matches.length === 1) return { categoryId: matches[0]!.id, needsCategory: false, outcome: "sorted" };
  return { categoryId: null, needsCategory: true, outcome: matches.length > 1 ? "ambiguous" : "no-match" };
}

/** The category fields a stored Google event carries after colour sorting. All optional (written only when set). */
export type EventColourFields = Pick<StoredEvent, "categoryId" | "needsCategory" | "manualCategory">;

/**
 * Re-derives a stored event's category fields from its own colour. Pure. Used by the sync (every calendar the app
 * reads) and the categories-sort-all-v1 migration, so a read-only calendar's events are sorted the same way as the
 * target's. Rules:
 *  - An app-pushed event (appOwned) is never sorted: its colour came from its category. Category fields are cleared.
 *  - A category set by hand (manualCategory) is preserved and never overwritten by a re-sort.
 *  - Otherwise the colour decides: exactly one matching category sorts it; none or more than one leaves it
 *    uncategorised and "needs category". Nothing is guessed.
 * The returned event is a fresh object; the three category fields are fully replaced (stale ones dropped).
 */
export function applyEventColour<E extends StoredEvent>(event: E, categories: readonly Pick<Category, "id" | "colour">[]): E {
  const { categoryId: _categoryId, needsCategory: _needsCategory, manualCategory: _manualCategory, ...rest } = event;
  const base = rest as E;
  if (event.appOwned) return base;
  if (event.manualCategory === true) return { ...base, categoryId: event.categoryId ?? null, manualCategory: true };
  const sort = sortByColour(event.colorId ?? null, categories);
  return sort.needsCategory ? { ...base, needsCategory: true } : { ...base, categoryId: sort.categoryId };
}
