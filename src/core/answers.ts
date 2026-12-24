import { ANSWER_WORDS, NO_REPLY } from "../copy";

/** "In", "Maybe", "Out", else "No reply": what one person said. A scratch is out. */
export const answerWord = (status: string | null | undefined) =>
  status === "scratch"
    ? ANSWER_WORDS.out
    : status && Object.hasOwn(ANSWER_WORDS, status)
      ? ANSWER_WORDS[status as keyof typeof ANSWER_WORDS]
      : NO_REPLY;

/** "2 no reply": how many said nothing. */
export const noReplyCount = (count: number) =>
  `${count} ${NO_REPLY.toLowerCase()}`;

/** "1st", "2nd", "3rd", "11th". */
export const ordinal = (value: number) => {
  const tens = value % 100;
  const end =
    tens > 10 && tens < 14
      ? "th"
      : (["th", "st", "nd", "rd"][value % 10] ?? "th");
  return `${value}${end}`;
};

/** "Waitlist, 2nd": a person's one-based place on it. */
export const waitlistWords = (place: number) => `Waitlist, ${ordinal(place)}`;
