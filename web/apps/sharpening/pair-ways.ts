import { feel } from "../../../packages/ui/src/feel";
import { refusalWords } from "../../../packages/ui/src/states";
import type { EventRoster } from "../../client";
import { toast } from "../../ui";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import { UNDO_CLOSED } from "./bench/pair";
import { takeBack } from "./jobs";
import { useWorkProfile } from "./player-query";

/** What can still be done with a pair beside recording it: taken back, or taken off the bench. */
export function usePairWays(player: string, event?: EventRoster) {
  const { guild } = useWorkspace();
  const csrf = useWorkProfile(guild, player, event).profile.data?.csrf ?? "";
  const write = useWrite(guild, csrf, true, "always");
  const scope = `pair-${player}`;
  const booked = event?.reservations.some((item) => item.user_id === player);
  return {
    scope,
    busy: write.isPending,
    /** The same call from the toast and from the receipt. Too late for it, `late` corrects. */
    undo: (completedAt: number, late?: () => void) =>
      takeBack(
        (body) => write.mutateAsync(body),
        {
          action: "profile-undo",
          profileId: player,
          sessionId: event?.id,
          completedAt,
        },
        (error, again) =>
          late && booked && UNDO_CLOSED.test(error.message)
            ? late()
            : toast(refusalWords(error), "error", {
                scope,
                action: again && { label: "Try again", run: again },
              }),
      ),
    remove: async (name: string, done: () => void) => {
      try {
        await write.mutateAsync({
          action: "walkin-remove",
          profileId: player,
          sessionId: event?.id,
        });
        feel("success");
        toast(`${name} is off the bench`, "success", { scope });
        done();
      } catch (error) {
        feel("failure");
        toast(refusalWords(error), "error", { scope });
      }
    },
  };
}
