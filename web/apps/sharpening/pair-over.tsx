import { useNavigate, useSearch } from "@tanstack/react-router";
import { toast } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import type { EventRoster } from "../../client";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import { useBenchState } from "./bench/context";
import { UNDO_CLOSED } from "./bench/pair";
import { draftFor, takeBack, waitingOf } from "./jobs";
import { PairWork } from "./pair";
import type { Trouble } from "./pair-work";
import { useWorkProfile } from "./player-query";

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
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const csrf = useWorkProfile(guild, player, event).profile.data?.csrf ?? "";
  const write = useWrite(guild, csrf, true, "always");
  const pair = waitingOf(event, player);
  const scope = `pair-${player}`;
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
      onRemove={async () => {
        try {
          await write.mutateAsync({
            action: "walkin-remove",
            profileId: player,
            sessionId: event.id,
          });
          bench.drafts.delete(player);
          feel("success");
          toast(`${pair?.name} is off the bench`, "success", { scope });
          close();
        } catch (error) {
          feel("failure");
          toast((error as Error).message, "error", { scope });
        }
      }}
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
            ? () =>
                takeBack(
                  (body) => write.mutateAsync(body),
                  {
                    action: "profile-undo",
                    profileId: player,
                    sessionId: event.id,
                    completedAt,
                  },
                  (error, again) =>
                    pair?.booked && UNDO_CLOSED.test(error.message)
                      ? bench.correct(player)
                      : toast(error.message, "error", {
                          scope,
                          action: again && { label: "Try again", run: again },
                        }),
                )
            : undefined,
        });
      }}
    />
  );
}
