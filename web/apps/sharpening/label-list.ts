/** What the server says of a label and of a batch, as far as the lists need it. */
export type LabelRow = {
  code: string;
  label: string;
  created_at: number;
  revoked_at: number | null;
  profile_id: string | null;
  player_name: string | null;
  player_number: string | null;
  batch_id?: string | null;
};
export type Batch = { batch_id: string; count: number; created_at: number };
export type LabelState = "assigned" | "unassigned" | "revoked";

export const labelState = (label: LabelRow): LabelState =>
  label.revoked_at ? "revoked" : label.profile_id ? "assigned" : "unassigned";

const ORDER: LabelState[] = ["assigned", "revoked", "unassigned"];

/** What each label of a batch is, for its paper: in use, revoked, free. Only when every one of
 * them was read; otherwise nobody can say. */
export function cellsOf(batch: Batch, labels: LabelRow[]) {
  const own = labels.filter((label) => label.batch_id === batch.batch_id);
  if (own.length !== batch.count) return undefined;
  return own
    .map(labelState)
    .sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
}

/** What is under the date of a batch. */
export function batchWords(count: number, cells?: LabelState[]) {
  if (!cells) return undefined;
  if (cells.every((cell) => cell === "revoked")) return "All revoked";
  return `${cells.filter((cell) => cell === "assigned").length} of ${count} in use`;
}

/** Labels side by side on the paper, as it is drawn. */
export const columns = (count: number) =>
  count <= 6 ? 6 : count <= 30 ? 8 : count <= 60 ? 12 : 25;

/** Read whole, a list stands by player: those in use, those free, those revoked. */
export function inOrder<T extends LabelRow>(labels: T[]) {
  const place = { assigned: 0, unassigned: 1, revoked: 2 };
  return [...labels].sort(
    (a, b) =>
      place[labelState(a)] - place[labelState(b)] ||
      (a.player_name ?? "").localeCompare(b.player_name ?? "") ||
      a.label.localeCompare(b.label),
  );
}

export function tally(labels: LabelRow[]) {
  const count = { assigned: 0, unassigned: 0, revoked: 0 };
  for (const label of labels) count[labelState(label)] += 1;
  return count;
}

/** The last five batches, and the chosen one if it is older. */
export function papersOf(batches: Batch[], chosen?: string) {
  const last = batches.slice(0, 5);
  const older = batches.slice(5).find((batch) => batch.batch_id === chosen);
  return older ? [...last, older] : last;
}

/** What a player's own list finds. */
export const searchedLabels = (labels: LabelRow[], query = "") => {
  const needle = query.trim().toLowerCase();
  return labels.filter((label) =>
    [label.code, label.label, label.player_name].some((words) =>
      words?.toLowerCase().includes(needle),
    ),
  );
};

/** A player's own labels and, while one searches, the free ones it finds: a printed blank is
 * picked from here. */
export const playerLabels = (
  own: LabelRow[],
  free: LabelRow[],
  query: string,
) => [
  ...searchedLabels(own, query),
  ...(query.trim() ? searchedLabels(free, query) : []),
];

/** Labels on one US Letter page with a browser's usual margins, 2 mm between them. */
export const LETTER = { across: 5, down: 7 };
export const pages = (count: number) =>
  Math.ceil(count / (LETTER.across * LETTER.down));
