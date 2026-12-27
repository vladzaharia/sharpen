import { ApiError } from "../../client";
import { Failure } from "../../ui";
import { useWorkspace } from "../../workspace";
import { WriteError } from "../../write-error";
import type { Answers } from "./answers";

/** An answer that stays waiting until the person does something, said above the bar. */
export function HeldAnswers({ held }: { held: Answers["held"] }) {
  const { guild } = useWorkspace();
  if (!held) return null;
  const { error, resend } = held;
  const own =
    error instanceof ApiError &&
    (error.status === 401 || error.message === "This page is out of date.");
  return (
    <div className="stride-held">
      {own ? (
        <WriteError error={error} guild={guild} reset={resend} />
      ) : (
        <Failure
          error={error}
          fallback="Couldn’t send your answer"
          retry={resend}
          action={false}
        />
      )}
    </div>
  );
}
