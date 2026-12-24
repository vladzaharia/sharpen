import { useMutation } from "@tanstack/react-query";
import { toast } from "../../../packages/ui/src";
import { FILM_AUTO } from "../../../src/copy";
import { filmAutoCost } from "../../../src/credits/catalog";
import { ApiError, get, post } from "../../client";
import { useSignal } from "../../offline/signal";
import { Switch } from "../../ui";

/** A Captain's or Alternate's switch for automatic film, with what it costs. */
export function FilmAutoSwitch({
  guild,
  team,
  on,
  saved,
}: {
  guild: string;
  team: string;
  on: boolean;
  saved: () => Promise<unknown>;
}) {
  const signal = useSignal();
  const change = useMutation({
    mutationFn: async (filmAuto: boolean) => {
      const { csrf } = await get<{ csrf: string }>("/api/session");
      await post("/api/gameday/credits", guild, csrf, { team, filmAuto });
    },
    onSettled: () => saved(),
    onError: (error) =>
      toast(
        error instanceof ApiError && error.status < 500
          ? error.message
          : "Couldn’t save. Try again.",
        "error",
      ),
  });
  return (
    <div className="hone-credits__auto">
      <Switch
        label={FILM_AUTO}
        // Shown as chosen while it saves; a refusal puts it back.
        checked={change.isPending ? change.variables : on}
        disabled={!signal.on || change.isPending}
        onCheckedChange={(next) => change.mutate(next)}
      />
      <small>{filmAutoCost()}</small>
    </div>
  );
}
