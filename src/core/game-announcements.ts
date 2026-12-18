import { teamTextError } from "./team-text";

export const ANNOUNCEMENT_MAX = 300;
export const ANNOUNCEMENT_MISSING = "Announcement not found.";

export function announcementTextError(text: string) {
  const value = text.trim();
  return !value || value.includes("\0") || value.length > ANNOUNCEMENT_MAX
    ? `Use 1 to ${ANNOUNCEMENT_MAX} characters.`
    : teamTextError(value);
}
