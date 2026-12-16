// The locked category → Google event colour mapping, shared by the server and the browser UI. The app owns these
// colours (they are no longer editable); they match Google Calendar's own event-colour palette, so a pushed item
// shows the same colour in Google and in the app. Chips, the Overview legend and Settings all read from here.

/** The seven default categories and the Google colour id each is locked to. */
export const CATEGORY_COLOUR_BY_NAME: Readonly<Record<string, string>> = {
  Study: "9",   // Blueberry
  Work: "7",    // Peacock
  Admin: "8",   // Graphite
  Home: "5",    // Banana
  Health: "10", // Basil
  People: "4",  // Flamingo
  Personal: "6" // Tangerine
};

/** Google Calendar's event-colour palette: colour id → human name and CSS hex. */
export const GOOGLE_EVENT_COLOURS: Readonly<Record<string, { name: string; hex: string }>> = {
  "1": { name: "Lavender", hex: "#7986cb" },
  "2": { name: "Sage", hex: "#33b679" },
  "3": { name: "Grape", hex: "#8e24aa" },
  "4": { name: "Flamingo", hex: "#e67c73" },
  "5": { name: "Banana", hex: "#f6bf26" },
  "6": { name: "Tangerine", hex: "#f4511e" },
  "7": { name: "Peacock", hex: "#039be5" },
  "8": { name: "Graphite", hex: "#616161" },
  "9": { name: "Blueberry", hex: "#3f51b5" },
  "10": { name: "Basil", hex: "#0b8043" },
  "11": { name: "Tomato", hex: "#d50000" }
};

/** The one neutral colour for items with no category. */
export const NO_CATEGORY_COLOUR = "#9aa0a6";

/** The locked colour id for a category: its name's fixed mapping if it is one of the seven, else its stored colour. */
export function lockedColourId(name: string, storedColour: string | null | undefined): string | null {
  return CATEGORY_COLOUR_BY_NAME[name] ?? storedColour ?? null;
}

/** The CSS hex for a colour id; an unknown or null id (e.g. no category) resolves to the neutral colour. */
export function colourHexFor(colourId: string | null | undefined): string {
  return colourId && GOOGLE_EVENT_COLOURS[colourId] ? GOOGLE_EVENT_COLOURS[colourId]!.hex : NO_CATEGORY_COLOUR;
}

/** The display hex for a category, honouring the locked mapping; no category → the neutral colour. */
export function categoryHex(name: string | null | undefined, storedColour: string | null | undefined): string {
  if (name == null) return NO_CATEGORY_COLOUR;
  return colourHexFor(lockedColourId(name, storedColour));
}
