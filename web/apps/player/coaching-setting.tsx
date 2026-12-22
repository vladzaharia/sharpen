import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Shield } from "lucide-react";
import { useId } from "react";
import { ListRow, Switch, toast } from "../../../packages/ui/src";
import type { MyTeam } from "../../../src/player/views";
import { Crest, clubCrest } from "../../brand";
import { post } from "../../client";
import { usePhone } from "../device/context";
import { honeQuery } from "../hone/data";
import { meQuery, type PlayerMe, type Read } from "./api";

const name = "Hone+ for Goalies";

export function CoachingSettings({
  data,
  quick,
}: {
  data: Read<PlayerMe>;
  quick?: { team?: string };
}) {
  const eligible = data.teams.filter(
    (team) =>
      team.hone === "plus" &&
      team.coachingView &&
      (!quick?.team || team.id === quick.team),
  );
  const grouped = !!quick && eligible.length > 1;
  const switches = eligible.map(
    (team) =>
      team.coachingView && (
        <CoachingSetting
          key={team.id}
          data={data}
          team={team}
          view={team.coachingView}
          quick={quick}
          grouped={grouped}
        />
      ),
  );
  return grouped ? (
    <fieldset className="account-goalies">
      <legend className="account-label">
        <Shield size={20} aria-hidden />
        {name}
      </legend>
      {switches}
    </fieldset>
  ) : (
    switches
  );
}

function CoachingSetting({
  data,
  team,
  view,
  quick,
  grouped,
}: {
  data: Read<PlayerMe>;
  team: MyTeam;
  quick?: { team?: string };
  grouped: boolean;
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
    onError: (error) => {
      if (!quick) toast(error.message, "error");
    },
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
  const club = data.teams.length > 1 ? team.name : undefined;
  const label = club ? `${name} · ${club}` : name;
  const control = (
    <Switch
      id={id}
      label={label}
      hideLabel
      aria-label={label}
      checked={save.isPending ? save.variables : view.position === "goalie"}
      pending={save.isPending}
      onCheckedChange={(on) => save.mutate(on)}
    />
  );
  if (quick)
    return (
      <div>
        <div className="account-toggle">
          <label htmlFor={id} className="account-label">
            {grouped ? (
              <Crest team={clubCrest(team)} size={22} decorative />
            ) : (
              <Shield size={20} aria-hidden />
            )}
            <span>
              {grouped ? team.name : name}
              {club && !grouped && !quick.team && <small>{club}</small>}
            </span>
          </label>
          {control}
        </div>
        {save.error && (
          <p className="field-error" role="alert">
            {save.error.message}
          </p>
        )}
      </div>
    );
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
      menu={control}
    />
  );
}
