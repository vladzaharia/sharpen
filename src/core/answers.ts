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
