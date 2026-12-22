import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SwitchBlock, SwitchHalves } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import type { SwitchMessage } from "../../../packages/ui/src/switch-block";
import type { MyTeam } from "../../../src/player/views";
import { usePhone } from "../../apps/device/context";
import { honeQuery } from "../../apps/hone/data";
import { HoneMark } from "../../apps/hone/mark";
import { meQuery, type PlayerMe, type Read } from "../../apps/player/api";
import { Crest, clubCrest } from "../../brand";
import { post } from "../../client";

const NAME = "Hone+ for Goalies";
type Choice = { team: MyTeam; goalie: boolean };

/** Saves for which position Hone+ speaks to this person in a team. */
function useGoalies(data: Read<PlayerMe>) {
  const phone = usePhone();
  const client = useQueryClient();
  const { guildId: guild, csrf } = data;
  const [waiting, wait] = useState<Choice | null>(null);
  const save = useMutation({
    gcTime: 0,
    retry: false,
    networkMode: "always",
    mutationFn: async ({ team, goalie }: Choice) => {
      await post("/api/player/hone", guild, csrf, {
        team: team.id,
        requestId: crypto.randomUUID(),
        action: "practice",
        revision: team.coachingView?.revision,
        change: { op: "position", position: goalie ? "goalie" : "skater" },
      });
    },
    onSuccess: () => {
      if (phone?.native) phone.refresh();
    },
    onSettled: async (_, __, { team }) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: meQuery(guild).queryKey }),
        client.invalidateQueries({
          queryKey: honeQuery(guild, team.id, false).queryKey,
        }),
      ]);
    },
  });
  const { mutate } = save;
  const teams = data.teams;
  useEffect(() => {
    if (!waiting) return;
    const resume = () => {
      if (!navigator.onLine) return;
      wait(null);
      // Changed meanwhile, elsewhere: that answer stands.
      const team = teams.find(({ id }) => id === waiting.team.id);
      if (team?.coachingView?.revision === waiting.team.coachingView?.revision)
        mutate(waiting);
    };
    window.addEventListener("online", resume, { once: true });
    resume();
    return () => window.removeEventListener("online", resume);
  }, [waiting, teams, mutate]);
  const change = (choice: Choice) => {
    feel("tick");
    save.reset();
    if (navigator.onLine) mutate(choice);
    else wait(choice);
  };
  const tried =
    waiting ?? (save.isPending || save.isError ? save.variables : undefined);
  const message: SwitchMessage | null = waiting
    ? {
        tone: "waits",
        text: waiting.goalie
          ? "Turns on when connected"
          : "Turns off when connected",
        action: "Cancel",
        onAction: () => wait(null),
      }
    : save.isError && tried
      ? {
          tone: "failed",
          text: save.error.message,
          action: "Try again",
          onAction: () =>
            change({
              ...tried,
              team: teams.find(({ id }) => id === tried.team.id) ?? tried.team,
            }),
        }
      : null;
  return {
    change,
    message,
    pending: save.isPending ? save.variables.team.id : undefined,
    value: (team: MyTeam) =>
      tried?.team.id === team.id
        ? tried.goalie
        : team.coachingView?.position === "goalie",
  };
}

/** Only for a person with Hone+. Without it there is no word about it. */
export function GoaliesBlock({
  data,
  team,
}: {
  data: Read<PlayerMe>;
  /** Only this one, when one is chosen. */
  team?: string;
}) {
  const goalies = useGoalies(data);
  const teams = data.teams.filter(
    (item) =>
      item.hone === "plus" && item.coachingView && (!team || item.id === team),
  );
  const [only] = teams;
  if (!only) return null;
  const sign = <HoneMark plus size={26} />;
  if (teams.length > 1)
    return (
      <SwitchHalves
        name={NAME}
        sign={sign}
        paint="snow"
        halves={teams.map((item) => ({
          id: item.id,
          name: item.name,
          sign: <Crest team={clubCrest(item)} size={28} decorative />,
          value: goalies.value(item),
          pending: goalies.pending === item.id,
        }))}
        message={goalies.message}
        onChange={(id, goalie) => {
          const item = teams.find((each) => each.id === id);
          if (item) goalies.change({ team: item, goalie });
        }}
      />
    );
  return (
    <SwitchBlock
      name={NAME}
      fact={!team && data.teams.length > 1 ? only.name : undefined}
      sign={sign}
      paint="snow"
      value={goalies.value(only)}
      pending={!!goalies.pending}
      message={goalies.message}
      onChange={(goalie) => goalies.change({ team: only, goalie })}
    />
  );
}
