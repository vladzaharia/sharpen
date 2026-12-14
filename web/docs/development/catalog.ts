import type { ComponentType } from "react";
import { examples as actions } from "./groups/actions.ts";
import { examples as charts } from "./groups/charts.ts";
import { examples as color } from "./groups/color.ts";
import { examples as conversation } from "./groups/conversation.ts";
import { examples as data } from "./groups/data.ts";
import { examples as dates } from "./groups/dates.ts";
import { examples as display } from "./groups/display.ts";
import { examples as editor } from "./groups/editor.ts";
import { examples as fields } from "./groups/fields.ts";
import { examples as files } from "./groups/files.ts";
import { examples as hockey } from "./groups/hockey.ts";
import { examples as inputs } from "./groups/inputs.ts";
import { examples as maps } from "./groups/maps.ts";
import { examples as media } from "./groups/media.ts";
import { examples as navigation } from "./groups/navigation.ts";
import { examples as overlays } from "./groups/overlays.ts";
import { examples as selection } from "./groups/selection.ts";
import { examples as status } from "./groups/status.ts";
import { examples as structure } from "./groups/structure.ts";
import { examples as transitions } from "./groups/transitions.ts";
import { examples as typography } from "./groups/typography.ts";
import { examples as utilities } from "./groups/utilities.ts";
import { examples as setup } from "./setup.ts";

type PublicName = keyof typeof import("@sharpen/ui");
export type Example = {
  id: string;
  title: string;
  file: `${string}.tsx`;
  usage: string;
  api: Partial<Record<PublicName, string>>;
  types?: Record<string, string>;
  /** More examples of components introduced earlier in this article. */
  also?: readonly Extract<PublicName, Capitalize<PublicName>>[];
};
export type Previews<T extends readonly Example[]> = Record<
  T[number]["file"],
  ComponentType
>;
export type Sources = Record<string, string>;

// Only the original examples had source fragments at the package root.
// New examples link directly to their own article.
const original = new Set([
  "sub-offers",
  "forms",
  "dialogs",
  "app-frame",
  "lineup-actions",
  "game-tour",
  "line-notes",
  "rink-entrances",
  "season-games",
  "team-colors",
  "motion",
  "game-reply",
  "tables-and-jerseys",
]);
export const hasRootBookmark = ({ id }: Example) => original.has(id);

export const groups = [
  { key: "inputs", title: "Form controls", examples: inputs },
  { key: "actions", title: "Actions and shortcuts", examples: actions },
  { key: "fields", title: "Input formats", examples: fields },
  { key: "selection", title: "Selection", examples: selection },
  { key: "dates", title: "Dates and times", examples: dates },
  { key: "color", title: "Color", examples: color },
  { key: "navigation", title: "Navigation", examples: navigation },
  { key: "overlays", title: "Menus and panels", examples: overlays },
  { key: "display", title: "Layout and lists", examples: display },
  { key: "typography", title: "Typography", examples: typography },
  { key: "status", title: "Status and progress", examples: status },
  { key: "data", title: "Tables and filters", examples: data },
  { key: "structure", title: "Trees and boards", examples: structure },
  { key: "charts", title: "Charts and metrics", examples: charts },
  { key: "media", title: "Images and media", examples: media },
  { key: "maps", title: "Maps and books", examples: maps },
  { key: "files", title: "Files and gestures", examples: files },
  { key: "editor", title: "Writing and code", examples: editor },
  { key: "conversation", title: "Conversations", examples: conversation },
  { key: "transitions", title: "Motion", examples: transitions },
  { key: "utilities", title: "Access and locale", examples: utilities },
  { key: "hockey", title: "Hockey", examples: hockey },
] as const;
export const articles = [
  { key: "setup", title: "SharpenUI", examples: setup },
  ...groups,
] as const;
export type Article = (typeof articles)[number];
export function names(example: Example) {
  return Object.keys(example.api).concat(Object.keys(example.types ?? {}));
}
