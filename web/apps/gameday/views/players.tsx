import { useQuery } from "@tanstack/react-query";
import { UserPlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SeasonLinksProvider } from "../../../parts/season/links";
import { lookOf } from "../../../parts/season/look";
import { SideArea, useSide } from "../../../shell/area";
import { Failed, useFailedPaint } from "../../../shell/failed";
import { Pending } from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { useJoinAsks } from "../../join-requests";
import { AddPlayer } from "../add-player";
import { playersQuery, retryRead } from "../data";
import { useOnline, type ViewProps } from "../gameday";
import { JoinAsks } from "../join-asks";
import { AddFirst, headcount, NoPlayers, Rail, RosterFrame } from "../roster";
import { countsLine } from "../roster-words";
import { TeamStrip } from "../season-goals";
import { rallySeasonLinks } from "../season-tabs";
import { rallySides } from "../sides";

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
  const side = useSide();
  const form = usePageDetail("detail");
  const adding = form.value === "add";
  const asking = form.value === "asks";
  const asks = useJoinAsks(guild, team.id, online);
  const list = lookOf(team, true);
  const [narrowed, setNarrowed] = useState(false);
  // With the side gone, the keys are on the player it was left for.
  const left = useRef<string>(undefined);
  const chosen = side.name === "player" ? side.rest : undefined;
  useEffect(() => {
    if (chosen) left.current = chosen;
    else if (left.current) {
      document
        .querySelector<HTMLElement>(
          `[data-player="${CSS.escape(left.current)}"]`,
        )
        ?.focus({ preventScroll: true });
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
  const { count, groups, viewer } = read.data;
  const counts = countsLine(groups);
  const add = () => form.open("add", { side: undefined });
  const out = groups
    .map((group) => ({
      ...group,
      players: group.players.filter((player) => !player.hasContact),
    }))
    .filter((group) => group.players.length);
  const without = out.reduce((sum, group) => sum + group.players.length, 0);
  const only = narrowed && without > 0;
  return (
    <SeasonLinksProvider value={rallySeasonLinks}>
      <RosterFrame
        title={title}
        paint={list.hero}
        dress={!count}
        line={
          <>
            {asks.waiting > 0 && (
              <button
                type="button"
                className="rally-roster__asked"
                aria-haspopup="dialog"
                onClick={() => form.open("asks", { side: undefined })}
              >
                <UserPlus aria-hidden />
                {asks.waiting} asked to join
              </button>
            )}
            {count > 0 && <p>{headcount(count)}</p>}
            {counts && <p className="rally-roster__counts">{counts}</p>}
            {without > 0 && (
              <button
                type="button"
                className="rally-roster__without"
                aria-pressed={only}
                onClick={() => setNarrowed(!only)}
              >
                {without} without contact
                {only && <X size={18} aria-hidden />}
              </button>
            )}
          </>
        }
        action={count > 0 && <AddFirst disabled={!online} onAdd={add} />}
      >
        {count ? (
          <>
            <TeamStrip guild={guild} team={team.id} />
            <Rail
              groups={only ? out : groups}
              me={viewer?.personId}
              colors={list.dark}
            />
          </>
        ) : (
          <NoPlayers colors={list.dark} disabled={!online} onAdd={add} />
        )}
      </RosterFrame>
      <SideArea sides={rallySides} place="/apps/gameday/team/players" />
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
