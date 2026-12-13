import type { GameAnnouncement } from "../../src/team/announcements";

export type AnnouncementVersion = Pick<GameAnnouncement, "id" | "version">;
type Note = GameAnnouncement & { dismissed?: boolean };

export function acknowledged(
  note: AnnouncementVersion,
  receipts: readonly AnnouncementVersion[],
) {
  return receipts.some(
    ({ id, version }) => id === note.id && version === note.version,
  );
}

/** Keep Workshop's change order. Two changes can have the same timestamp. */
export function unreadAnnouncements(
  notes: readonly Note[],
  local: readonly AnnouncementVersion[],
) {
  return notes.filter((note) => !note.dismissed && !acknowledged(note, local));
}

/** A reader's acknowledgement doesn't change Rally's shared game revision. */
export function applyDismissals(
  notes: Note[] | undefined,
  receipts?: readonly AnnouncementVersion[],
) {
  if (!receipts?.length) return notes;
  return notes?.map((note) =>
    !note.dismissed && acknowledged(note, receipts)
      ? { ...note, dismissed: true }
      : note,
  );
}
