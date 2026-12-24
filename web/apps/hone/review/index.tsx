import { ArrowRight, ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button, Empty, IconButton } from "../../../../packages/ui/src";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { PageBack } from "../../../shell/back";
import { Styles } from "../../../shell/styles";
import { scrollerOf } from "../../scroller";
import { stopPlayback } from "../lesson";
import { reviewLink } from "../links";
import { useHonePages } from "../pages";
import { Prep } from "../prep";
import prep from "../prep.css?url";
import { MyPrep } from "../prep-mine";
import { Meeting, Opponent, Scouting } from "../prep-scout";
import { Match, Matchups } from "../prep-versus";
import { Film } from "./findings";
import { JerseyDispute } from "./jersey-dispute";
import {
  type Page,
  personalGame,
  type ReviewProps,
  type ReviewVisit,
  returnPage,
  reviewScope,
  type Surface,
} from "./model";
import { PlayerReview, Players } from "./personal";
import { reportLink } from "./report-model";
import styles from "./review.css?url";
import { Team } from "./team";

function first({
  start,
  staff,
  game,
  player,
  opponentRef,
  prep,
  move,
  data,
  example,
}: ReviewProps): Page {
  if (example) return example;
  if (staff && opponentRef && (start === "scouting" || start === "matchups"))
    return reportLink(data, start, opponentRef, game);
  switch (start) {
    case "prep":
      return { name: "prep", ...prep };
    case "team":
      return { name: "team", game, key: prep?.key };
    case "review":
      if (staff && !player)
        return { name: "team", game: game ?? data.last?.id };
      return { name: "review", player: staff ? player : undefined, game, move };
    case "players":
      return player
        ? { name: "review", player, game, move }
        : { name: "players", game };
    case "scouting":
      return game ? { name: "meeting", game } : { name: "scouting" };
    default:
      return { name: start, game };
  }
}

function phaseName(
  { next, now }: ReviewProps["data"],
  { phase }: { phase?: number },
  staff: boolean,
) {
  // A player has no bench: the page is the same until the game is over.
  if (!staff) return phase === 2 ? "After the game" : "Game prep";
  const at = phase ?? (!next ? 2 : next.startsAt <= now ? 1 : 0);
  return ["Before the game", "Bench cues", "After the game"][at];
}

function title(page: Page, staff: boolean) {
  switch (page.name) {
    case "prep":
      return staff ? "Opponent brief" : "Game prep";
    case "review":
      return staff ? "Player review" : "My review";
    case "players":
      return "Player coaching";
    case "team":
      return "Team findings";
    case "film":
      return "Film room";
    case "scouting":
      return "Scouting";
    case "opponent":
      return "Scouting report";
    case "meeting":
      return "Game review";
    case "matchups":
    case "match":
      return "Head to head";
  }
}

function screen(page: Page, surface: Surface, clip: ReviewProps["clip"]) {
  switch (page.name) {
    case "prep":
      return surface.staff ? (
        <Prep surface={surface} phase={page.phase} selected={page.key} />
      ) : (
        <MyPrep surface={surface} phase={page.phase} selected={page.key} />
      );
    case "team":
      return <Team surface={surface} game={page.game} selected={page.key} />;
    case "review":
      return (
        <PlayerReview surface={surface} game={page.game} player={page.player} />
      );
    case "players":
      return <Players surface={surface} game={page.game} />;
    case "film":
      return <Film surface={surface} page={page} clip={clip} />;
    case "scouting":
      return <Scouting surface={surface} />;
    case "opponent":
      return (
        <Opponent
          surface={surface}
          id={page.id}
          game={page.game}
          selected={page.key}
          lead={page.lead}
        />
      );
    case "meeting":
      return (
        <Meeting
          surface={surface}
          game={page.game}
          club={page.club}
          reads={page.reads}
        />
      );
    case "matchups":
      return <Matchups surface={surface} game={page.game} />;
    case "match":
      return <Match surface={surface} page={page} />;
  }
}

export function ReviewSurface(props: ReviewProps) {
  const { data, staff, start, resume } = props;
  const allowed =
    data.hone &&
    data.plus &&
    (staff || start === "prep" || start === "review" || start === "team");
  const scope = reviewScope(props);
  return (
    <Workspace
      key={scope}
      {...props}
      allowed={allowed}
      resume={allowed && resume?.scope === scope ? resume : undefined}
    />
  );
}

function Workspace(props: ReviewProps & { allowed: boolean }) {
  const { data, staff, practice, onBack, clip, dispute, allowed, resume } =
    props;
  const root = useRef<HTMLDivElement>(null);
  const pages = useHonePages();
  const [initial] = useState<ReviewVisit>(
    () =>
      resume?.current ?? { page: first(props), top: 0, choice: props.choice },
  );
  const view = pages?.current?.review ?? initial;
  const [pending, ask] = useState<ReturnType<typeof personalGame>>();
  const { page } = view;
  const reports = allowed && page.name === "review" ? props.reports : undefined;

  useLayoutEffect(() => {
    const element = root.current;
    if (!element || view.top < 0) return;
    if (
      view.page.name === "film" &&
      view.page.watch &&
      view.focus === undefined
    ) {
      const selected = element.querySelector<HTMLButtonElement>(
        '.hr-dates button[aria-expanded="true"]',
      );
      if (selected) {
        selected.focus({ preventScroll: true });
        selected.scrollIntoView({ block: "start" });
        return;
      }
    }
    scrollerOf(element)?.scrollTo(0, view.top);
    const opener =
      view.focus !== undefined
        ? element.querySelectorAll("button")[view.focus]
        : null;
    (opener ?? element).focus({ preventScroll: true });
  }, [view]);

  function capture(): ReviewVisit {
    const element = root.current;
    const buttons = element?.querySelectorAll("button");
    const focus =
      buttons && document.activeElement instanceof HTMLButtonElement
        ? Array.from(buttons).indexOf(document.activeElement)
        : undefined;
    return {
      page: returnPage(page),
      choice: view.choice,
      top: scrollerOf(element)?.scrollTop ?? 0,
      focus,
    };
  }

  function open(next: Page) {
    stopPlayback();
    const page =
      next.name === "opponent" && next.key ? { ...next, lead: next.key } : next;
    pages?.open(
      reviewLink(page),
      { review: { page, top: 0 } },
      { review: capture() },
    );
  }

  function back() {
    stopPlayback();
    onBack();
  }

  function report(game: string) {
    if (staff) return;
    const target = personalGame(data, game);
    if (!target) return;
    return () => {
      if (pending) return;
      stopPlayback();
      root.current?.querySelector("video")?.pause();
      ask(target);
    };
  }

  function leave() {
    stopPlayback();
    return {
      scope: reviewScope(props),
      history: [],
      current: capture(),
    };
  }
  const visit: Surface["visit"] = props.openVisit
    ? (target) => props.openVisit?.(target, leave())
    : undefined;
  const team = reports?.team;
  const teamDate =
    allowed &&
    page.name === "review" &&
    !reports?.goalies &&
    !staff &&
    data.scrimmages?.sessions.some((s) => scrimmageKey(s.date) === page.game)
      ? page.game
      : undefined;
  const surface: Surface = {
    data,
    staff,
    color: props.color,
    logo: props.logo,
    reports,
    observations: {
      choice: view.choice,
      choose: (change) => surface.select(page, { ...view.choice, ...change }),
    },
    skating:
      page.name === "review"
        ? {
            move: page.move,
            choose: (move) => surface.select({ ...page, move }, view.choice),
          }
        : undefined,
    busy: props.busy,
    visit,
    replay: visit,
    learn: visit ? (detail) => visit({ page: "focus", detail }) : undefined,
    practice: (drill, detail) => practice(drill, detail, leave()),
    open,
    report,
    stepOut(to) {
      const prior = pages?.previous?.review?.page;
      const begun = data.next && data.next.startsAt <= data.now;
      if (prior?.name === "prep" && (prior.phase ?? (begun ? 1 : 0)) !== 1)
        return back();
      stopPlayback();
      pages?.open(
        reviewLink(to),
        { review: { page: to, top: -1 } },
        { review: capture() },
        "replace",
      );
    },
    select(next, choice) {
      // The game picker can return to the overview that opened this row.
      // Keep focus on the picker and avoid a second copy of that visit.
      const prior = pages?.previous?.review?.page;
      if (
        !choice &&
        next.name === "review" &&
        !next.move &&
        prior?.name === "review" &&
        prior.player === next.player &&
        prior.game === next.game
      )
        return back();
      const link =
        reports && next.name === "review"
          ? {
              page:
                reports.goalies && !reports.positions
                  ? ("goalies" as const)
                  : ("findings" as const),
              detail:
                reports.goalies && !reports.positions ? "findings" : undefined,
              move: next.move,
              filters: {
                subject: next.player ? `player-${next.player}` : "personal",
                game: next.game,
              },
            }
          : reviewLink(next);
      pages?.open(
        choice ? { ...link, filters: { ...link.filters, ...choice } } : link,
        { review: { page: next, top: -1, choice } },
        { review: capture() },
        "tab",
      );
    },
  };
  const whole =
    allowed &&
    (page.name === "prep" ||
      page.name === "team" ||
      page.name === "scouting" ||
      page.name === "opponent" ||
      page.name === "meeting" ||
      page.name === "matchups" ||
      page.name === "match");
  if (whole)
    return (
      <div className="hone-prep" ref={root} tabIndex={-1}>
        <Styles href={prep} />
        <fieldset className="hone-prep__field" disabled={props.busy}>
          <PageBack
            onBack={back}
            disabled={props.busy}
            listed={pages?.fromHome}
          />
          <h1 className="sr-only">
            {page.name === "prep"
              ? phaseName(data, page, staff)
              : title(page, staff)}
          </h1>
          {screen(page, surface, clip)}
        </fieldset>
      </div>
    );
  return (
    <div className="app-content hone-review" ref={root} tabIndex={-1}>
      <link rel="stylesheet" href={styles} precedence="hone-review" />
      <fieldset className="hr-content" disabled={props.busy}>
        <header className="hr-heading">
          <PageBack onBack={back} disabled={props.busy}>
            <IconButton label="Back" variant="quiet" onClick={back}>
              <ChevronLeft size={22} aria-hidden />
            </IconButton>
          </PageBack>
          <h1>
            {reports?.goalies
              ? "Goalie review"
              : allowed
                ? title(page, staff)
                : "Game review"}
          </h1>
          {staff && page.name === "scouting" && visit && (
            <Button
              variant="quiet"
              onClick={() => visit({ page: "video", detail: "scouting" })}
            >
              Scout games
            </Button>
          )}
          {reports?.goalies && page.name === "review" && visit && (
            <Button
              className="hr-team-link"
              variant="quiet"
              aria-label="Goalie coaching"
              onClick={() =>
                visit({
                  page: "coaching",
                  detail: "goalie",
                  filters: {
                    subject: page.player ? `player-${page.player}` : "personal",
                    game: page.game,
                  },
                })
              }
            >
              Coaching <ArrowRight size={16} aria-hidden />
            </Button>
          )}
          {teamDate ? (
            <Button
              className="hr-team-link"
              variant="quiet"
              aria-label="Team findings"
              onClick={() => open({ name: "team", game: teamDate })}
            >
              Team <ArrowRight size={16} aria-hidden />
            </Button>
          ) : (
            team &&
            visit && (
              <Button
                className="hr-team-link"
                variant="quiet"
                aria-label={
                  team === "recordings" ? "Team film" : "Team findings"
                }
                onClick={() =>
                  visit({ page: "findings", filters: { subject: team } })
                }
              >
                Team <ArrowRight size={16} aria-hidden />
              </Button>
            )
          )}
        </header>
        {reports?.positions}
        {allowed ? (
          screen(page, surface, clip)
        ) : (
          <Empty>Review unavailable</Empty>
        )}
      </fieldset>
      {pending && (
        <JerseyDispute
          pending={pending}
          current={
            staff || !allowed
              ? undefined
              : personalGame(
                  data,
                  page.name === "review" ? page.game : pending.id,
                )
          }
          send={dispute}
          onClose={() => ask(undefined)}
          onSuccess={() => {
            if (page.name === "film") back();
          }}
        />
      )}
    </div>
  );
}
