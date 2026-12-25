/** "14:48" is 888 seconds and "14" is 14 minutes. Anything else, "14:5" included, is no time. */
export function filmSeconds(text: string) {
  const match = /^(\d{1,3})(?::([0-5]\d))?$/.exec(text.trim());
  return match ? Number(match[1]) * 60 + Number(match[2] ?? 0) : NaN;
}
