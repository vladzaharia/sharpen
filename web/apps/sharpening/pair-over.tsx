import { useNavigate, useSearch } from "@tanstack/react-router";
import { toast } from "../../../packages/ui/src";
import type { EventRoster } from "../../client";
import { useBenchState } from "./bench/context";
import { draftFor, waitingOf } from "./jobs";
import { PairWork } from "./pair";
import { usePairWays } from "./pair-ways";
import type { Trouble } from "./pair-work";

/** The page of one pair over its bench, with which it shares what is set on the pair. */
export function PairOver({
  event,
  player,
  late,
  behind,
  stop,
}: {
  event: EventRoster;
  player: string;
  late: boolean;
  behind: boolean;
  stop?: Trouble;
}) {
  const bench = useBenchState();
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const ways = usePairWays(player, event);
  const pair = waitingOf(event, player);
  const { scope } = ways;
  const booked = pair?.hollow_id ?? "";
  const close = () =>
    void navigate({
      to: ".",
      search: { ...search, reservation: undefined },
      replace: true,
      resetScroll: false,
    });
  return (
    <PairWork
      player={player}
      name={pair?.name}
      event={event}
      late={late}
      stop={stop}
      behind={behind}
      draft={draftFor(bench.drafts.get(player), booked).draft}
      tries={bench.attempts}
      keep={(draft) => {
        bench.drafts.set(player, { ...draft, booked });
        bench.redraw();
      }}
      onClose={close}
      onRemove={() =>
        ways.remove(pair?.name ?? "", () => {
          bench.drafts.delete(player);
          close();
        })
      }
      onDone={(outcome, said, name, completedAt) => {
        const tone = said === "sharpened" ? "success" : "neutral";
        if (outcome === "corrected") {
          toast(`${name}, ${said}`, tone, { scope });
          return;
        }
        bench.drafts.delete(player);
        bench.redraw();
        close();
        toast(`${name}, ${said}`, tone, {
          scope,
          undo: completedAt
            ? () => ways.undo(completedAt, () => bench.correct(player))
            : undefined,
        });
      }}
    />
  );
}
