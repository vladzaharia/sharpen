import { useQuery } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useEffect, useRef } from "react";
import { SeasonLinksProvider } from "../../../parts/season/links";
import { lookOf } from "../../../parts/season/look";
import { Failed, useFailedPaint } from "../../../shell/failed";
import { Gone } from "../../../shell/gone";
import { Button, Failure, Pending } from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { PlayerReport } from "../../hone/player-report";
import { useJoinAsks } from "../../join-requests";
import { AddPlayer } from "../add-player";
import { playersQuery, readFailure, retryRead } from "../data";
import { useOnline, type ViewProps } from "../gameday";
import { JoinAsks } from "../join-asks";
import { AddFirst, headcount, NoPlayers, Rail, RosterFrame } from "../roster";
import { PlayerPage } from "../roster-player";
import { countsLine } from "../roster-words";
import { TeamStrip } from "../season-goals";
import { rallySeasonLinks } from "../season-tabs";

export const title = "Players";

/** Who the team has, by position. The marks are the exceptions: no way to reach them, a suspension. */
export default function Players({ team, guild, today }: ViewProps) {
  const online = useOnline();
  const lost = useFailedPaint();
  const read = useQuery({
    ...playersQuery(guild, team.id),
    refetchOnMount: "always",
    retry: retryRead,
  });
  const detail = usePageDetail("player");
  const form = usePageDetail("detail");
  const adding = form.value === "add";
  const asking = form.value === "asks";
  const asks = useJoinAsks(guild, team.id, online);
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
      <RosterFrame title={title} paint={lost}>
        <Failed
          under
          scene="broke"
          what="players"
          error={read.error}
          retry={() => void read.refetch()}
        />
      </RosterFrame>
    );
  // The line says how many asked, and on a phone the page starts below it.
  if (!read.data || asks.loading)
    return (
      <RosterFrame title={title} paint={list.hero}>
        <div className="stride-season__none">
          <Pending />
        </div>
      </RosterFrame>
    );
  // A list still being read may yet name them.
  if (!adding && detail.value && !selected && !read.isFetching)
    return (
      <RosterFrame title={title} paint={list.hero}>
        <div className="rally-roster__gone">
          <Gone
            as="p"
            lines={["Player", "not found"]}
            action={title}
            go={detail.close}
          />
        </div>
      </RosterFrame>
    );
  const { count, groups, viewer } = read.data;
  const counts = countsLine(groups);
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
          dress={!count}
          line={
            count > 0 && (
              <>
                <p>{headcount(count)}</p>
                {counts && <p className="rally-roster__counts">{counts}</p>}
              </>
            )
          }
          action={
            (count > 0 || asks.waiting > 0) && (
              <>
                {asks.waiting > 0 && (
                  <Button
                    aria-haspopup="dialog"
                    onClick={() => form.open("asks", { player: undefined })}
                  >
                    <UserPlus aria-hidden />
                    {asks.waiting} asked to join
                  </Button>
                )}
                {count > 0 && <AddFirst onAdd={add} />}
              </>
            )
          }
        >
          {count ? (
            <>
              <TeamStrip guild={guild} team={team.id} />
              <Rail
                groups={groups}
                me={viewer?.personId}
                colors={list.dark}
                open={open}
              />
            </>
          ) : (
            <NoPlayers colors={list.dark} onAdd={add} />
          )}
        </RosterFrame>
      )}
      {asking && (
        <JoinAsks asks={asks} timeZone={today.timeZone} onClose={form.close} />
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
