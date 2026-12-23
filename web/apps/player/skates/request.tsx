import { useState } from "react";
import { Button, TextArea } from "../../../../packages/ui/src";
import { feel } from "../../../../packages/ui/src/feel";
import { useTeamText } from "../../team-text";
import { useNeedsSignal } from "../next/signal";
import { useWrite } from "../shared";
import { hollowWords, inches } from "./blade";
import { useSkates } from "./context";
import { Curves, Refused } from "./deck-parts";

const NOTE_LIMIT = 300;

/** Hollows the shop does not have, and I have not asked for yet. */
export const requestable = ({
  data,
}: Pick<ReturnType<typeof useSkates>, "data">) =>
  data.hollows.filter(
    ({ id, available }) =>
      !available && !data.requests.some(({ hollowId }) => hollowId === id),
  );

/** What was chosen while it can still be asked for, or else the first ask. */
export function askingOf(
  chosen: string,
  skates: Pick<ReturnType<typeof useSkates>, "data">,
) {
  return requestable(skates).some(({ id }) => id === chosen)
    ? chosen
    : firstAsk(skates);
}

/** The hollow to start from: the one closest to what they skate on. */
export function firstAsk(skates: Pick<ReturnType<typeof useSkates>, "data">) {
  const options = requestable(skates);
  const own = inches(
    (skates.data.current ?? skates.data.saved)?.label ?? "1/2",
  );
  const far = ({ label }: { label: string }) =>
    Math.abs((inches(label) ?? 9) - (own ?? 0.5));
  return [...options].sort((a, b) => far(a) - far(b))[0]?.id ?? "";
}

export function RequestDeck({
  hollow,
  setHollow,
}: {
  hollow: string;
  setHollow: (id: string) => void;
}) {
  const skates = useSkates();
  const { go } = skates;
  const options = requestable(skates);
  const [note, setNote] = useState("");
  const { refusal, setRefusal } = skates;
  const noSignal = useNeedsSignal("Requesting needs a signal");
  const { write, isBusy } = useWrite();
  const sharing = useTeamText();
  const chosen = options.find(({ id }) => id === hollow);
  const words = chosen ? hollowWords(chosen.label) : "";
  const busy = isBusy("request");
  return (
    <form
      className="stride-skates__deck is-request"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!chosen || !(await sharing.allow(note))) return;
        setRefusal(null);
        const outcome = await write(
          "request",
          "request-hollow",
          { hollow: chosen.id, note: note.trim() },
          { inlineFailure: true, waitForRead: true },
        );
        if (outcome.ok) {
          feel("success");
          outcome.notify(`Requested ${words}`);
          go({ is: "home" });
        } else if (outcome.kind === "failed") {
          feel("failure");
          setRefusal({ words: outcome.message, about: words });
        }
      }}
    >
      <h2 className="sr-only">Request a hollow</h2>
      <Curves
        label="Hollows not on offer, deepest first"
        options={options}
        value={hollow}
        long
        onChange={setHollow}
      />
      <div className="stride-skates__note is-wide">
        <TextArea
          label="Note"
          placeholder="For outdoor ice"
          rows={2}
          maxLength={NOTE_LIMIT}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          aria-describedby="skates-note"
        />
        <small aria-hidden className="stride-skates__count">
          {note.length}/{NOTE_LIMIT}
        </small>
        <small id="skates-note">Sharpeners see your note.</small>
      </div>
      <Refused refusal={refusal} />
      <Button
        type="submit"
        variant="primary"
        size="big"
        wide
        blocked={noSignal}
        disabled={busy || !chosen}
      >
        Request {words}
      </Button>
      <Button wide disabled={busy} onClick={() => go({ is: "home" })}>
        Go back
      </Button>
      {sharing.dialog}
    </form>
  );
}
