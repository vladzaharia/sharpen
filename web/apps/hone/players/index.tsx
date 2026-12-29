import { useQuery } from "@tanstack/react-query";
import { Film, Layers, Play, Upload, Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button, Poster } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { ALL_DATES, REVIEWS } from "../../../../src/copy";
import { resultWords } from "../../../../src/core/results";
import { clipSources } from "../../../../src/team/coaching/practice-reads";
import { keyOf } from "../../../../src/team/coaching/report-key";
import { PageBack } from "../../../shell/back";
import { gamesQuery } from "../../player/api";
import { opponentTeam } from "../../player/shared";
import type { Visit } from "../data";
import dates from "../date/date.css?url";
import { type DateClip, dateVisit } from "../date/model";
import { Bare } from "../empty/art";
import { FilmStyles } from "../film/styles";
import { stopPlayback } from "../lesson";
import { iceStyle } from "../lesson/ice";
import { Choice, EVERY_DATE } from "../one/choice";
import { type Dated, dateChoice } from "../one/dates";
import type { Half } from "../one/half";
import { Head } from "../one/head";
import { useOrigin } from "../return";
import frame from "../review/frame.css?url";
import { person, type Surface } from "../review/model";
import { PlayersAside, PlayersList, type Way, Ways } from "./list";
import { playerRows } from "./model";
import { PlayerAside, PlayerBody, usePlayer } from "./player";
import css from "./players.css?url";
import type { PlayersProps } from "./types";

const PLAYERS = "Players";

/** The players of the team, and the page of one of them. */
export function PlayersPage(props: PlayersProps) {
  const { data, staff, visit } = props;
  if (!staff) return <ForCaptains {...props} />;
  const id = playerOf(data, visit.player);
  return id ? <One key={id} {...props} id={id} /> : <Everybody {...props} />;
}

/** Whom the address names: a page opened here holds the player, a link their
 * key. */
export function playerOf(data: PlayersProps["data"], asked?: string) {
  if (!asked) return;
  return [
    ...(data.evidence?.players ?? []).map((p) => p.id),
    ...(data.reviews ?? []).map((r) => r.personId),
    ...data.practice.roster.map((p) => p.id),
  ].find((id) => id === asked || keyOf(id) === asked);
}

function Page({
  props: { onBack, busy, origin },
  head,
  children,
}: {
  props: PlayersProps;
  head: ReactNode;
  children?: ReactNode;
}) {
  const root = useOrigin(origin);
  return (
    <div
      className="hone-date hone-players"
      ref={root}
      tabIndex={-1}
      style={iceStyle}
    >
      <FilmStyles href={frame} />
      <FilmStyles href={dates} />
      <FilmStyles href={css} />
      <PageBack onBack={onBack} disabled={busy} />
      <div className="hone-date__head">{head}</div>
      <div className="hone-date__aside">{children}</div>
    </div>
  );
}

/** A league game in the choice wears the other team's crest and its result. */
function useDressed({ data, staff }: PlayersProps, rows: Dated[]) {
  const results = useQuery(
    gamesQuery(data.guildId, {
      team: data.team,
      segment: "results",
      ...(staff && { surface: "gameday" as const }),
    }),
  );
  return rows.map((date) => {
    const row = results.data?.games.find((g) => g.id === date.id);
    if (!row || date.session) return dateChoice(date);
    const { goalsFor, goalsAgainst, decidedIn } = row.result ?? {};
    return dateChoice({
      ...date,
      crest: opponentTeam(row),
      end:
        goalsFor != null && goalsAgainst != null
          ? resultWords(goalsFor, goalsAgainst, { decidedIn })
          : undefined,
    });
  });
}

function Everybody(props: PlayersProps) {
  const { data, visit, busy, go, change } = props;
  const { game } = visit;
  const { rows, dates } = playerRows(data, game);
  const choices = useDressed(props, dates);
  const seen = rows.some((p) => p.habit || p.games);
  const side = { data, rows, game, busy, go };
  const to = (next: Visit) => {
    stopPlayback();
    change(next);
  };
  return (
    <Page
      props={props}
      head={
        <Head
          id="hone.reviews"
          title={REVIEWS}
          tone="happened"
          end={
            dates.length > 0 && (
              <Choice
                label="Dates"
                value={dates.some((d) => d.id === game) ? (game ?? null) : null}
                all={EVERY_DATE}
                rows={choices}
                paint="steel"
                onChange={(id) =>
                  to({ page: "players", game: id ?? undefined })
                }
              />
            )
          }
          bar={
            <Slab
              label="Whose clips"
              buttons
              views
              disabled={busy}
              value="players"
              options={[
                { value: "team", label: "Team" },
                { value: "players", label: PLAYERS },
              ]}
              onChange={(next) =>
                next === "team" &&
                to(
                  game
                    ? dateVisit("team", game)
                    : { page: "findings", filters: { subject: "team" } },
                )
              }
            />
          }
        >
          {visit.player ? (
            <Nobody
              lines={["Player", "not found"]}
              act={{
                label: PLAYERS,
                sign: Users,
                go: () => to({ page: "players", game }),
              }}
            />
          ) : seen ? (
            <PlayersList {...side} />
          ) : dates.length ? (
            <Nobody
              lines={["Film", "not found"]}
              act={{
                label: ALL_DATES,
                sign: Film,
                go: () => to({ page: "players" }),
              }}
            />
          ) : (
            <Nobody
              lines={["Nobody has", "film yet"]}
              act={{
                label: "Add film",
                sign: Upload,
                go: () => go({ page: "video" }),
              }}
            />
          )}
        </Head>
      }
    >
      <PlayersAside {...side} />
    </Page>
  );
}

/** What is missing, over the empty rink, with the one way on. */
function Nobody({ lines, act }: { lines: string[]; act?: Way }) {
  return (
    <div className="hone-players__none">
      <Bare of="players" />
      <Poster lines={lines} cap={0.195} as="h2" />
      {act && (
        <Button variant="ink" size="big" wide onClick={act.go}>
          <act.sign aria-hidden /> {act.label}
        </Button>
      )}
    </div>
  );
}

function One(props: PlayersProps & { id: string }) {
  const { data, visit, id, busy, go, change } = props;
  const of = usePlayer(data, id);
  const choices = useDressed(props, of.dates);
  const info = person(data, id);
  const me = data.practice.self?.id === id;
  const [half, turn] = useState<Half>(visit.half ? "todo" : "happened");
  const [picked, pick] = useState(visit.watch);
  const [habit, setHabit] = useState(visit.detail);
  const clip =
    of.clips.find((c) => c.id === picked && c.habit === habit) ??
    of.clips.find((c) => c.id === picked) ??
    of.clips.find((c) => c.habit === habit) ??
    of.clips[0];
  const surface: Surface = {
    data,
    staff: props.staff,
    color: props.color,
    logo: props.logo,
    tell: props.write,
    guild: data.guildId,
    busy,
    visit: go,
    practice: (page, detail) => go({ page, detail }),
    report: () => undefined,
    replay: (next) => {
      stopPlayback();
      go(next);
    },
    open: () => {},
    select: () => {},
  };
  const both = {
    props,
    surface,
    of,
    clip,
    player: { id, name: info?.name ?? "", number: info?.number },
    pick: (next: DateClip) => {
      setHabit(next.habit);
      pick(next.id);
    },
  };
  return (
    <Page
      props={props}
      head={
        <Head
          id="hone.reviews"
          title={REVIEWS}
          name={me ? "You" : (info?.name ?? "")}
          tone={half === "todo" ? "todo" : "happened"}
          back={{
            label: PLAYERS,
            press: () => {
              stopPlayback();
              change({ page: "players" });
            },
          }}
          end={
            of.dates.length > 0 && (
              <Choice
                label="Dates"
                value={null}
                all={EVERY_DATE}
                rows={choices}
                paint={half === "todo" ? "plus" : "steel"}
                onChange={(game) =>
                  game && go(dateVisit({ kind: "player", id }, game))
                }
              />
            )
          }
        >
          <PlayerBody {...both} half={half} turn={turn} />
        </Head>
      }
    >
      <PlayerAside
        {...both}
        pick={(next) => {
          both.pick(next);
          document
            .querySelector(".hone-players")
            ?.closest(".shell-place")
            ?.scrollTo?.({ top: 0 });
        }}
      />
    </Page>
  );
}

/** The Captains' page, opened by a player. */
function ForCaptains(props: PlayersProps) {
  const { data, staff, go } = props;
  return (
    <Page
      props={props}
      head={
        <Head id="hone.reviews" title={REVIEWS} tone="happened">
          <Nobody
            lines={["For Captains"]}
            act={{
              label: REVIEWS,
              sign: Film,
              go: () => go({ page: "findings" }),
            }}
          />
        </Head>
      }
    >
      <Ways
        ways={[
          ...(clipSources(data, staff).length
            ? [
                {
                  label: "Reviewed clips",
                  sign: Play,
                  go: () => go({ page: "watch" }),
                },
              ]
            : []),
          {
            label: "Drills",
            sign: Layers,
            go: () => go({ page: "library" }),
          },
        ]}
      />
    </Page>
  );
}
