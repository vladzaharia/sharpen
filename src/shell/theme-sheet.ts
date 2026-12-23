import sheets from "../../web/generated/themes.json" with { type: "json" };

/** The style sheet of a worn theme. A theme that has none is plain. */
export const themeSheet = (worn?: string) =>
  worn && Object.hasOwn(sheets, worn)
    ? (sheets as Record<string, string>)[worn]
    : undefined;

/** The one theme file a page asks for. */
export function themeLink(worn?: string) {
  const sheet = themeSheet(worn);
  return sheet
    ? `<link rel="stylesheet" href="${sheet}" data-theme-sheet="">`
    : "";
}
