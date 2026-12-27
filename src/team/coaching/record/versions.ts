// The numbers of a film's reading, a part each, and which stored records are due
// to be read again. video/record-versions.json is read by both sides: a part's
// number is how many raises it has there. video/vision/record/form.py reads the
// same. A new record carries the numbers it was made with.
import current from "../../../../video/record-versions.json";

export const READ_PARTS = ["places", "puck", "answers", "skeletons"] as const;
export type ReadPart = (typeof READ_PARTS)[number];
/** An old record carries none: 0 for every part. */
export type Versions = Record<ReadPart, number>;
/** Each states what films gain. With a shape, only films of that picture shape gain. */
export type Raises = Record<ReadPart, { gain: string; shape?: string }[]>;

export const versionsNow = (list: Raises = current) =>
  Object.fromEntries(
    READ_PARTS.map((part) => [part, list[part].length]),
  ) as Versions;

/** The parts for which a stored record is due. None: it is left as it is. */
export const dueParts = (
  made: Versions | undefined,
  shape?: string,
  list: Raises = current,
) =>
  READ_PARTS.filter((part) =>
    list[part]
      .slice(made?.[part] ?? 0)
      .some((raise) => !raise.shape || raise.shape === shape),
  );
