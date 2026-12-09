/** Titles that are not open adult Stick and Puck: youth and family, female-only, SJHA. */
const EXCLUDED =
  /\b(youth|ltp|family|female|sjha)\b|\b\d{1,2}\s*(and|&)\s*under\b/i;

export function excludedTitle(title: string): boolean {
  return EXCLUDED.test(title);
}
