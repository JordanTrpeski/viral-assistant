// Sorting Google-created events into categories by their Google event colour (colorId). Pure: no I/O.
// Exactly one category with that colour → that category. None, or more than one → no category, and the item is
// marked "needs category" so the owner picks; nothing is guessed. Category colours are Google colour id strings.
import type { Category } from "./model.js";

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
