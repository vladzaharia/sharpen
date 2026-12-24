import { useRouter } from "@tanstack/react-router";
import { bestAt, figureOf, type SeasonGame } from "../../parts/season/log";
import { playerPaths } from "../../routes";
import { useWorkspace } from "../../workspace";
import type { MyTeam, PlayerMe, StatsLine } from "./api";
import { scoreOf } from "./next/words";
import { useSteps } from "./season-best";
import { SharePane } from "./share-pane";
import { clubSearch, dateShort, ownTeam } from "./shared";

/** As many games as the picture has room for. */
const SHOWN = 11;

/** The season and its best night as pictures. */
export function ShareSeason({
  person,
  team,
  line,
  games,
  goalie,
  season,
  numeral,
  onClose,
}: {
  /** The number on the card. */
  numeral: string;
  person: PlayerMe & { personId: string };
  team?: MyTeam;
  line: StatsLine;
  games: SeasonGame[];
  goalie: boolean;
  /** The season's name, signed on its picture. */
  season?: string;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const router = useRouter();
  const best = games[bestAt(games)];
  const steps = useSteps(best);
  const row = best?.row;
  const us = row
    ? ownTeam(row)
    : { name: team?.name ?? "", logoUrl: team?.logo, colour: team?.color };
  const score = row && scoreOf(row);
  const { number, of } = figureOf(line, goalie);
  const { href } = router.buildLocation({
    to: playerPaths.person,
    params: { personId: person.personId },
    search: clubSearch(guild),
  });
  return (
    <SharePane
      onClose={onClose}
      words={`${number} ${of}`}
      url={new URL(href, location.origin).href}
      list={[
        { kind: "season", name: "My season" },
        ...(row?.myLine && score
          ? [{ kind: "night" as const, name: "Best night" }]
          : []),
      ]}
      facts={{
        us,
        them: best?.opponent ?? us,
        score: score ?? { home: 0, away: 0 },
        date: best ? dateShort(best.startsAt, best.zone) : "",
        steps,
        scorers: [],
        me: { first: person.name?.split(" ")[0], numeral },
        night:
          row?.myLine && score
            ? { mvp: best.mvp, line: row.myLine }
            : undefined,
        season: { name: season, line, games: games.slice(-SHOWN), goalie },
      }}
    />
  );
}
