import { useState } from "react";
import { ConfirmDialog } from "../../../packages/ui/src";
import { dropOutOfWords } from "../../../src/copy";
import { useNeedsSignal } from "./next/signal";
import { useWrite } from "./shared";

type Game = { id: string; name: string };

/** Out of the other of two games. The server says when that needs a yes first. */
export async function dropOut(
  write: ReturnType<typeof useWrite>["write"],
  { id, name }: Game,
  confirmed?: true,
) {
  const said = await write("out-other", "answer", {
    gameId: id,
    status: "out",
    confirmed,
  });
  if (said.ok) said.notify(`Out of ${name}.`);
  return said.ok ? "done" : said.kind;
}

/** The one way out of a clashing game: send first, ask only when asked to. */
export function useDropOut() {
  const { busy, write } = useWrite();
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const [asked, setAsked] = useState<Game & { note?: string }>();
  const leave = async (game: Game & { note?: string }, confirmed?: true) => {
    if ((await dropOut(write, game, confirmed)) === "confirm") setAsked(game);
  };
  const dialog = asked && (
    <ConfirmDialog
      title={dropOutOfWords(asked.name)}
      confirm="I’m out"
      cancel="Keep spot"
      onClose={() => setAsked(undefined)}
      onConfirm={() => {
        setAsked(undefined);
        void leave(asked, true);
      }}
    >
      {asked.note && <p>{asked.note}</p>}
    </ConfirmDialog>
  );
  return { busy: busy !== null, noSignal, leave, dialog };
}
