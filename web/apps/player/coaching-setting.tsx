import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Shield } from "lucide-react";
import { useId } from "react";
import { ListRow, Switch, toast } from "../../../packages/ui/src";
import type { MyTeam } from "../../../src/player/views";
import { post } from "../../client";
import { usePhone } from "../device/context";
import { honeQuery } from "../hone/data";
import { meQuery, type PlayerMe, type Read } from "./api";

export function CoachingSetting({
  data,
  team,
  view,
}: {
  data: Read<PlayerMe>;
  team: MyTeam;
  view: NonNullable<MyTeam["coachingView"]>;
}) {
  const id = useId();
  const phone = usePhone();
  const client = useQueryClient();
  const { guildId: guild, csrf } = data;
  const save = useMutation({
    gcTime: 0,
    retry: false,
    networkMode: "always",
    mutationFn: async (goalie: boolean) => {
      await post("/api/player/hone", guild, csrf, {
        team: team.id,
        requestId: crypto.randomUUID(),
        action: "practice",
        revision: view.revision,
        change: { op: "position", position: goalie ? "goalie" : "skater" },
      });
    },
    onError: (error) => toast(error.message, "error"),
    onSuccess: () => {
      if (phone?.native) phone.refresh();
    },
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: meQuery(guild).queryKey }),
        client.invalidateQueries({
          queryKey: honeQuery(guild, team.id, false).queryKey,
        }),
      ]);
    },
  });
  const name = "Hone+ for Goalies";
  const club = data.teams.length > 1 ? team.name : undefined;
  const label = club ? `${name} · ${club}` : name;
  return (
    <ListRow
      lead={<Shield size={21} aria-hidden />}
      name={
        // The switch has its own accessible label, including the team.
        <label className="list-row__open" htmlFor={id} aria-hidden>
          {name}
        </label>
      }
      meta={club}
      menu={
        <Switch
          id={id}
          label={label}
          hideLabel
          aria-label={label}
          checked={save.isPending ? save.variables : view.position === "goalie"}
          pending={save.isPending}
          onCheckedChange={(on) => save.mutate(on)}
        />
      }
    />
  );
}
