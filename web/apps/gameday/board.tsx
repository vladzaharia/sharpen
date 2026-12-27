import { useSearch } from "@tanstack/react-router";
import { CheckCheck, Clock3, TriangleAlert, Wrench } from "lucide-react";
import {
  type CSSProperties,
  lazy,
  Suspense,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Board, Clock, Poster, toast } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { paintProps } from "../../../packages/ui/src/paint";
import { FIND_SUB, findWho } from "../../../src/copy";
import { Crest, clubCrest } from "../../brand";
import { SideLink } from "../../shell/area";
import { DetailsPlace } from "../../shell/place";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { clock, plural, stamp } from "../../team/format";
import { useTourPlan } from "../../tour/context";
import { Button, Empty, IconButton, Pending } from "../../ui";
import { usePageChange } from "../../use-page-search";
import { BenchPage, ChangeGame, paintOf, Queue, Ways } from "./bench";
import { LineBench, RestBench } from "./board/bench";
import { EmptyIce, LineIce } from "./board/ice";
import { nextOf, quietOf, statusOf, swapsOf } from "./board/model";
import { chipOf, LineupPeople } from "./board/people";
import { issuesOf, PostsTo, PublishSheet, SwapsInBar } from "./board/publish";
import { LineupSetup } from "./board/setup";
import { FillSlot } from "./board/slot";
import { withMarks } from "./board/stand";
import { useLineup } from "./board/state";
import { AlertRows, TroubleStrip, useTrouble } from "./board/trouble";
import { useHold } from "./board/use-hold";
import { useRest } from "./board/use-rest";
import { useWide } from "./board/use-wide";
import { WhyTag } from "./board/why";
import styles from "./board.css?url";
import { TABS } from "./day/parts";
import { timeParts } from "./day/words";
import type { ScreenProps } from "./frame";
import { PlayerSheet } from "./player-sheet";
import { findSubSide } from "./side-paths";
import { useGamePlace } from "./tactics";
import { WaitlistPanel } from "./waitlist";

const FindSubPanel = lazy(() =>
  import("./views/find-sub").then((module) => ({
    default: module.FindSubPanel,
  })),
);
type Layer = "publish" | "setup" | "goalie" | "issues";

/** The ice is the page: the line that is up stands on it, the others wait on their benches. */
export function Lineup(props: ScreenProps) {
  const { ops, online, send, time, held, conflicts, onStep } = props;
  const it = useLineup(props);
  const { board, enabled, roster, people, open } = it;
  const game = withMarks(props.game, ops, [...it.placed.keys()]);
  const trouble = useTrouble(
    props,
    it.open.some(({ slot }) => slot.startsWith("G")),
  );
  const place = useGamePlace();
  const wide = useWide();
  const below = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useRest(below, bar, !wide);
  const search = useSearch({ strict: false });
  const update = usePageChange();
  const [layer, setLayer] = useState<Layer | null>(null);
  const shut = () => setLayer(null);
  const chip = chipOf(search.show);
  const { beforeStart, lineupOpen } = time;
  const isPublished = roster?.state === "published";
  const at = Math.max(
    0,
    board.lines.findIndex(({ number }) => String(number) === search.line),
  );
  const up = board.lines[at];
  const others = [...board.lines.slice(at + 1), ...board.lines.slice(0, at)];
  const sent = game.roster?.published?.slots ?? [];
  const swaps = isPublished ? swapsOf(board, sent) : [];
  const quiet = isPublished ? quietOf(board, sent, swaps) : [];
  const issues = enabled && beforeStart ? issuesOf(game.people) : [];
  const show = (value?: string) => update({ show: value });

  // The first time the lines are there they skate out; a redraw is no arrival.
  const ice = useRef<HTMLDivElement>(null);
  const all = useRef<HTMLDivElement>(null);
  useHold(all);
  const had = useRef(!!roster);
  useLayoutEffect(() => {
    if (roster && !had.current && ice.current) ice.current.dataset.arrives = "";
    had.current = !!roster;
  }, [roster]);

  const pick = (slot: string) => {
    const row = it.groups
      .flatMap(({ rows }) => rows)
      .find((one) => one.slot === slot);
    if (row?.personId) return place.selectPlayer(row.personId);
    if (!beforeStart) return;
    if (slot.startsWith("G")) return setLayer("goalie");
    if (row || slot === "spare") place.selectSlot(slot);
  };

  const planning =
    online &&
    beforeStart &&
    game.kind !== "practice" &&
    !game.result &&
    !it.busy &&
    !ops.length &&
    !held &&
    !conflicts.length &&
    (!chip || chip === "short");
  const steps: string[] = [];
  const onIce = board.lines.some(({ spots }) => spots.some((s) => s.personId));
  if (planning && enabled && it.method?.matchPositions !== false) {
    if (isPublished && onIce) steps.push("gd-line-published");
    else if (lineupOpen && !roster && game.people.length)
      steps.push("gd-line-in", "gd-line-build");
    else if (lineupOpen && onIce) {
      if (it.method && game.honeEnabled !== false)
        steps.push(
          it.method.method === "smart"
            ? "gd-line-method"
            : "gd-line-traditional",
        );
      steps.push(open.length ? "gd-line-short" : "gd-line-in");
      steps.push("gd-line-preview");
    }
  }
  useTourPlan("rallyLine", {
    subject: `${game.id}:${roster?.revision ?? "new"}`,
    steps,
    offer: !isPublished && !chip,
  });

  const said = game.roster?.published?.at;
  const changes = swaps.length + quiet.length;
  const words = statusOf({
    // Counted as Update lists them: two who changed places are one change.
    roster: roster && { ...roster, staged: changes || roster.staged },
    opens:
      beforeStart && !lineupOpen && time.opens
        ? stamp(time.opens, Date.now() / 1000, game.timeZone)
        : null,
    at: said
      ? Date.now() / 1000 - said < 64800
        ? clock(said, game.timeZone)
        : stamp(said, Date.now() / 1000, game.timeZone)
      : null,
  });
  const next = nextOf({
    enabled,
    beforeStart,
    roster,
    board,
    rolled: !!game.rollCall?.at,
  });
  const goes = next === "after" ? "after" : "roll";
  const publish = async () => {
    if (await it.run(isPublished ? "roster-update" : "roster-publish")) shut();
  };
  const noSignal = online
    ? undefined
    : `${isPublished ? "Updating" : "Publishing"} needs a signal`;
  const locked = beforeStart && !lineupOpen && enabled;
  const inBar = layer === "publish" && wide && changes < 3;

  const main = locked ? (
    <Button variant="primary" disabled>
      {roster ? "Update lineup" : "Build lineup"}
    </Button>
  ) : next === "build" ? (
    <Button
      variant="primary"
      data-tour="gd-line-build"
      disabled={!!online && !it.ready}
      blocked={online ? undefined : "Drafting needs a signal"}
      onClick={() => void it.run("roster-rebuild")}
    >
      Build lineup
    </Button>
  ) : next === "publish" || next === "update" ? (
    <Button
      variant="primary"
      disabled={online && !it.ready}
      blocked={noSignal}
      onClick={() => {
        if (next === "publish") return void publish();
        feel("tick");
        setLayer("publish");
      }}
    >
      {next === "publish" ? "Publish lineup" : "Update lineup"}
    </Button>
  ) : next === "goalie" ? (
    <Button variant="primary" onClick={() => setLayer("goalie")}>
      {findWho("goalie", null)}
    </Button>
  ) : next === "skater" ? (
    <SideLink
      className="button button--primary"
      side={findSubSide(
        game.id,
        "skater",
        open.find(({ slot }) => !slot.startsWith("G"))?.position,
      )}
    >
      {FIND_SUB}
    </SideLink>
  ) : next === "lineups" ? (
    <Button
      variant="primary"
      disabled={online && (it.still || !it.method)}
      blocked={online ? undefined : "This needs a signal"}
      onClick={async () => {
        const sent = await send({
          action: "lineup-method",
          gameId: game.id,
          teamId: game.teamId,
          lineupEnabled: true,
        });
        if (sent === "saved")
          toast("Lineups on", "success", { scope: "lineup" });
      }}
    >
      Turn on lineups
    </Button>
  ) : (
    <Button variant="primary" onClick={() => onStep(goes)}>
      Next: {TABS[goes].words}
    </Button>
  );

  const list = (
    <LineupPeople
      props={{ ...props, game }}
      it={it}
      onPerson={place.selectPlayer}
      onSlot={pick}
    />
  );
  const rows = it.groups.flatMap((group) => group.rows);
  const person = place.player ? people.get(place.player) : undefined;
  const seat = place.player ? it.placed.get(place.player) : undefined;
  const vacant =
    place.fill === "spare" ||
    rows.some((row) => row.slot === place.fill && !row.personId);
  const move = (from: string, to: string) => {
    place.close();
    void it.move(from, to);
  };
  const goalOpen = open.find(({ slot }) => slot.startsWith("G"));

  return (
    <BenchPage
      props={props}
      title="Lineup"
      paint={paintOf(props)}
      sideTitle={wide ? "Players" : "Details"}
      side={wide && list}
      layers={
        <>
          {person && (
            <PlayerSheet
              game={game}
              ops={ops}
              lineup={it.groups}
              people={people}
              answers={it.answers}
              person={person}
              paint={paintOf(props)}
              slot={enabled ? (seat?.slot ?? null) : null}
              frozen={!it.movable}
              answerClosed={!lineupOpen}
              send={send}
              online={online}
              onAnswer={(status) => void it.answer(person, status)}
              onMove={move}
              onRoll={() => onStep("roll")}
              onClose={place.close}
            />
          )}
          {!person && place.fill && vacant && beforeStart && (
            <FillSlot
              game={game}
              people={people}
              lineup={it.groups}
              fill={place.fill}
              move={it.movable ? move : undefined}
              onClose={place.close}
            />
          )}
          {layer === "publish" && !inBar && (
            <PublishSheet
              game={game}
              swaps={swaps}
              quiet={quiet}
              people={people}
              busy={it.busy}
              blocked={!it.ready}
              onPublish={() => void publish()}
              onPick={({ id }) => {
                shut();
                place.selectPlayer(id);
              }}
              onClose={shut}
            />
          )}
          {layer === "issues" && (
            <PublishSheet
              game={game}
              title={plural(issues.length, "issue")}
              people={people}
              busy={it.busy}
              onPick={({ id }) => {
                shut();
                place.selectPlayer(id);
              }}
              onClose={shut}
            />
          )}
          {layer === "setup" && (
            <LineupSetup
              props={props}
              it={it}
              onWaitlist={() => {
                shut();
                show("waitlist");
              }}
              onClose={shut}
            />
          )}
          {chip === "waitlist" && (
            <Task title="Waitlist" onClose={() => show(undefined)}>
              <WaitlistPanel
                game={game}
                online={online}
                frozen={!beforeStart}
                ops={ops}
                send={(payload) => send(payload)}
              />
            </Task>
          )}
          {layer === "goalie" && (
            <Suspense
              fallback={
                <Task
                  title={findWho("goalie", null)}
                  paint="trouble"
                  onClose={shut}
                >
                  <Pending />
                </Task>
              }
            >
              <FindSubPanel
                onClose={shut}
                lead={
                  <AlertRows
                    props={props}
                    trouble={trouble}
                    alerts={trouble.goalie}
                  />
                }
                guild={game.guildId}
                team={game.teamId}
                dress={game.team ?? undefined}
                gameId={game.id}
                startsAt={game.startsAt}
                serverClock={game.serverClock}
                kind="goalie"
                position={null}
                goalieVacancy={planning && !!goalOpen}
                placement={(id) => {
                  const from = it.placed.get(id);
                  if (!from?.slot.startsWith("UN") || !goalOpen) return null;
                  return (
                    <Button
                      variant="primary"
                      disabled={!it.ready || from.queued || goalOpen.queued}
                      onClick={() => {
                        shut();
                        void it.move(from.slot, goalOpen.slot);
                      }}
                    >
                      Place {people.get(id)?.name} in goal
                    </Button>
                  );
                }}
              />
            </Suspense>
          )}
        </>
      }
    >
      <section className="rally-board" aria-label="Lineup">
        <Styles href={styles} />
        <Board
          label="Lineup"
          size="big"
          onPress={pick}
          onMove={(from, to) => void it.move(from, to)}
          refuse={() =>
            it.movable
              ? undefined
              : !beforeStart
                ? "The game has started"
                : !lineupOpen
                  ? "Edits are not open yet"
                  : roster
                    ? "Not now"
                    : "No lineup yet"
          }
        >
          <div
            ref={all}
            className="rally-board__all"
            data-off={enabled ? undefined : ""}
            style={
              { "--more": Math.max(0, others.length - 1) } as CSSProperties
            }
          >
            <div className="rally-board__rink" {...paintProps(paintOf(props))}>
              <div
                className="rally-board__say"
                data-tour={
                  isPublished ? "gd-line-published" : "gd-line-preview"
                }
              >
                <Poster
                  as="h2"
                  cap={wide ? 0.082 : 0.13}
                  width={0.7}
                  lines={enabled ? [up?.name ?? "Line 1"] : ["Lineups off"]}
                  aside={
                    <span className="rally-board__when">
                      <ChangeGame props={props} className="rally-board__game">
                        <Crest
                          size={34}
                          decorative
                          team={clubCrest({
                            name: String(game.opponent ?? "Practice"),
                            logo: game.opponentLogo as string | null,
                            color:
                              (game.opponentColor as string | null) ?? null,
                          })}
                        />
                        <b>{String(game.opponent ?? "Practice")}</b>
                      </ChangeGame>
                      <Clock {...timeParts(game.startsAt, game.timeZone)} />
                    </span>
                  }
                />
              </div>
              <div ref={ice}>
                {enabled && up ? (
                  <LineIce
                    game={game}
                    people={people}
                    line={up}
                    goalies={board.goalies}
                    label={up.name}
                  >
                    <WhyTag game={game} line={up} />
                  </LineIce>
                ) : (
                  <EmptyIce game={game} bare={!enabled} />
                )}
              </div>
            </div>
            <div className="rally-board__queue">
              <Queue props={props} />
            </div>
            {trouble.shown.length ? (
              <TroubleStrip
                props={props}
                trouble={trouble}
                onGoalie={() => setLayer("goalie")}
              />
            ) : (
              issues.length > 0 && (
                <div
                  className="rally-board__bench rally-board__trouble"
                  data-night=""
                  role="status"
                >
                  <span className="rally-board__sign">
                    <TriangleAlert aria-hidden />
                  </span>
                  <span>{plural(issues.length, "issue")}</span>
                  <button type="button" onClick={() => setLayer("issues")}>
                    Review
                  </button>
                </div>
              )
            )}
            {enabled && (
              <div
                className="rally-board__benches"
                {...paintProps(paintOf(props))}
              >
                {others.map((line, index) => (
                  <LineBench
                    key={line.number}
                    game={game}
                    it={it}
                    line={line}
                    spare={wide && index === others.length - 1}
                    onUp={() => {
                      feel("light");
                      update({ line: String(line.number) }, true);
                    }}
                  />
                ))}
                {(!wide || !others.length) && (
                  <RestBench
                    game={game}
                    it={it}
                    onPick={({ id }) => place.selectPlayer(id)}
                    onAll={show}
                  />
                )}
              </div>
            )}
          </div>
        </Board>
        {!wide && (
          <div className="rally-board__people" ref={below}>
            {game.people.length ? list : <Empty>Nobody</Empty>}
            <DetailsPlace />
          </div>
        )}
        <div className="rally-board__bar" ref={bar}>
          <i className="rally-board__edge" aria-hidden />
          {(enabled || (beforeStart && !lineupOpen)) && (
            <p
              className="rally-board__posted"
              data-open={words.open || undefined}
              role="status"
            >
              {words.open ? <Clock3 aria-hidden /> : <CheckCheck aria-hidden />}
              {words.text}
            </p>
          )}
          {!inBar && (
            <Ways
              props={props}
              tabs={(["roll", "after"] as const).filter((tab) => tab !== next)}
            />
          )}
          {inBar ? (
            <>
              <SwapsInBar swaps={swaps} quiet={quiet} people={people} />
              <PostsTo game={game} />
              <Button onClick={shut}>Cancel</Button>
              <Button
                variant="primary"
                disabled={!it.ready}
                onClick={() => void publish()}
              >
                Update
              </Button>
            </>
          ) : (
            <>
              {next === "publish" && !locked && <PostsTo game={game} />}
              {main}
              <IconButton
                label="Lineup setup"
                data-tour={
                  it.method?.method === "smart"
                    ? "gd-line-method"
                    : "gd-line-traditional"
                }
                onClick={() => setLayer("setup")}
              >
                <Wrench aria-hidden />
              </IconButton>
            </>
          )}
        </div>
      </section>
    </BenchPage>
  );
}
