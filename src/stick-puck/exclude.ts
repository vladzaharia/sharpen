/** Titles that are not open adult Stick and Puck: youth, family, women's and girls', SJHA. */
const EXCLUDED =
  /\b(youth|ltp|famil(y|ies)|female|sjha|women(['\u2019]?s)?|girls?|ladies|kids?)\b|\b\d{1,2}\s*(and|&)\s*under\b|\bu\d{1,2}\b|\b\d{1,2}u\b|\bunder\s*\d{1,2}\b/i;

export function excludedTitle(title: string): boolean {
  return EXCLUDED.test(title);
}
