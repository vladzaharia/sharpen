import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { GamedayPlayers } from "../../../../src/team/gameday-home";
import { get } from "../../../client";
import { SeasonLinksProvider } from "../../../parts/season/links";
import { lookOf } from "../../../parts/season/look";
import { Failure, Pending } from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { PlayerReport } from "../../hone/player-report";
import { AddPlayer } from "../add-player";
import { readFailure, retryRead } from "../data";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { AddButton, headcount, NoPlayers, Rail, RosterFrame } from "../roster";
import { PlayerPage } from "../roster-player";
import { rallySeasonLinks } from "../season-tabs";

export const title = "Players";

type Read = GamedayPlayers & Pick<ViewProps["today"], "guildId" | "viewer">;

/** Who the team has, by position. The marks are the exceptions: no way to reach them, a suspension. */
export default function Players({ team, guild, today }: ViewProps) {
  const online = useOnline();
  const read = useQuery({
    queryKey: [...todayKey(guild), "players", team.id],
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/players", {
        guild,
        values: { team: team.id },
        signal,
      }),
    refetchOnMount: "always",
    retry: retryRead,
  });
  const detail = usePageDetail("player");
  const form = usePageDetail("detail");
  const adding = form.value === "add";
  const list = lookOf(team, true);
  const players = read.data?.groups.flatMap((group) => group.players) ?? [];
  const selected =
    !adding && detail.value
      ? players.find((player) => player.personId === detail.value)
      : undefined;
  // Back at the rail, the keys are on the player it was left for.
  const left = useRef<string>(undefined);
  const chosen = selected?.personId;
  useEffect(() => {
    if (chosen) left.current = chosen;
    else if (left.current) {
      document
        .querySelector<HTMLElement>(
          `[data-player="${CSS.escape(left.current)}"]`,
        )
        ?.focus();
      left.current = undefined;
    }
  }, [chosen]);
  if (read.error || (!read.data && read.isPaused))
    return (
      <RosterFrame title={title} paint="steel">
        <div className="stride-season__none">
          <Failure
            error={readFailure(read.error, online)}
            retry={() => void read.refetch()}
          />
        </div>
      </RosterFrame>
    );
  if (!read.data)
    return (
      <RosterFrame title={title} paint={list.hero}>
        <Pending />
      </RosterFrame>
    );
  const { count, groups, viewer } = read.data;
  const add = () => form.open("add", { player: undefined });
  const open = (id: string) => detail.open(id, { guild, team: team.id });
  return (
    <SeasonLinksProvider value={rallySeasonLinks}>
      {selected ? (
        <PlayerPage
          player={selected}
          players={players}
          me={viewer?.personId}
          look={lookOf(team, false)}
          guild={guild}
          csrf={today.csrf}
          team={team.id}
          open={open}
          onClose={detail.close}
        >
          {online && read.isFetchedAfterMount && !read.isPaused && (
            <PlayerReport
              team={team}
              today={today}
              roster={read.data}
              personId={selected.personId}
            />
          )}
        </PlayerPage>
      ) : (
        <RosterFrame
          title={title}
          paint={list.hero}
          line={
            count > 0 && (
              <>
                <p>{headcount(count)}</p>
                <AddButton onAdd={add} />
              </>
            )
          }
        >
          {count ? (
            <Rail
              groups={groups}
              me={viewer?.personId}
              colors={list.dark}
              open={open}
            />
          ) : (
            <NoPlayers colors={list.dark} onAdd={add} />
          )}
        </RosterFrame>
      )}
      {adding && (
        <AddPlayer
          guild={guild}
          csrf={today.csrf}
          team={team.id}
          onClose={form.close}
        />
      )}
    </SeasonLinksProvider>
  );
}
