import { ChevronLeft } from "lucide-react";
import { type MouseEvent, useLayoutEffect, useRef, useState } from "react";
import { Button, Empty, IconButton } from "../../../../packages/ui/src";
import {
  FILM_ROOM,
  GAME_PREP,
  HEAD_TO_HEAD,
  OPPONENT_BRIEF,
  PLAYER_COACHING,
  REVIEWS,
  SCOUTING,
} from "../../../../src/copy";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { PageBack } from "../../../shell/back";
import { Styles } from "../../../shell/styles";
import { scrollerOf } from "../../scroller";
import { stopPlayback } from "../lesson";
import { reviewLink } from "../links";
import { useHonePages } from "../pages";
import { askPlan } from "../practice/asked";
import { Prep } from "../prep";
import prep from "../prep.css?url";
import { MyPrep } from "../prep-mine";
import { Meeting, Opponent, Scouting } from "../prep-scout";
import { Match, Matchups } from "../prep-versus";
import { TEAM } from "./band";
import { Film } from "./finding";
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
import { PlayerReview } from "./personal";
import { ForCaptains, Players } from "./players";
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
  if (!staff) return phase === 2 ? "After the game" : GAME_PREP;
  const at = phase ?? (!next ? 2 : next.startsAt <= now ? 1 : 0);
  return ["Before the game", "Bench cues", "After the game"][at];
}

function title(page: Page, staff: boolean) {
  switch (page.name) {
    case "prep":
      return staff ? OPPONENT_BRIEF : GAME_PREP;
    case "review":
      return REVIEWS;
    case "players":
      return PLAYER_COACHING;
    case "team":
      return TEAM.title;
    case "film":
      return FILM_ROOM;
    case "scouting":
      return SCOUTING;
    case "opponent":
      return "Scouting report";
    case "meeting":
      return "Game review";
    case "matchups":
    case "match":
      return HEAD_TO_HEAD;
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
          habits={page.habits}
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

/** The page's buttons, then those of the review that stand in the side area. */
function buttonsOf(page: HTMLElement) {
  const beside = document.querySelectorAll<HTMLButtonElement>(
    ".hone-frame__side button",
  );
  return [
    ...page.querySelectorAll("button"),
    ...Array.from(beside).filter((button) => !page.contains(button)),
  ];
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
      // Another game or position of one person's reviews changes what stands on the page,
      // never the page.
      key={
        props.reports
          ? `reviews-${props.data.team}-${props.player ?? ""}`
          : props.start === "team"
            ? `team-${props.data.team}`
            : scope
      }
      {...props}
      scope={scope}
      allowed={allowed}
      resume={allowed && resume?.scope === scope ? resume : undefined}
    />
  );
}

function Workspace(props: ReviewProps & { allowed: boolean; scope: string }) {
  const { data, staff, practice, onBack, clip, dispute, allowed, resume } =
    props;
  const root = useRef<HTMLDivElement>(null);
  const pages = useHonePages();
  // Safari gives a pressed button no focus, so the way back keeps it here.
  const pressed = useRef<HTMLButtonElement>(null);
  const press = (event: MouseEvent) => {
    pressed.current = (event.target as Element).closest("button");
  };
  const arrive = (): ReviewVisit =>
    resume?.current ?? { page: first(props), top: 0, choice: props.choice };
  const [start, restart] = useState(() => ({
    scope: props.scope,
    visit: arrive(),
  }));
  let initial = start.visit;
  if (start.scope !== props.scope) {
    initial = { ...arrive(), top: -1 };
    restart({ scope: props.scope, visit: initial });
  }
  const view = pages?.current?.review ?? initial;
  const [pending, ask] = useState<ReturnType<typeof personalGame>>();
  const [reported, setReported] = useState<string>();
  const { page } = view;
  const reports =
    allowed && (page.name === "review" || page.name === "team")
      ? props.reports
      : undefined;
  /** Reviews that were opened by a choice of team or player stay under it. */
  const linkOf = (next: Page) =>
    reports && next.name === "team"
      ? {
          page: "findings" as const,
          filters: {
            subject: "team",
            game: next.game,
            topic: next.key ?? undefined,
          },
        }
      : reviewLink(next);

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
    const opener =
      view.focus !== undefined ? buttonsOf(element)[view.focus] : null;
    // A row in a folded part takes focus only with its part open again.
    const fold = opener?.closest("details");
    if (fold) fold.open = true;
    scrollerOf(element)?.scrollTo(0, view.top);
    (opener ?? element).focus({ preventScroll: true });
  }, [view]);

  function capture(): ReviewVisit {
    const element = root.current;
    const buttons = element && buttonsOf(element);
    const focus =
      buttons && document.activeElement instanceof HTMLButtonElement
        ? buttons.indexOf(document.activeElement)
        : pressed.current
          ? buttons?.indexOf(pressed.current)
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
      linkOf(page),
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
  const personal = page.name === "review";
  const links = !personal
    ? []
    : [
        ...(reports?.goalies && visit
          ? [
              {
                name: "Goalie coaching",
                coaching: true,
                go: () =>
                  visit({
                    page: "coaching",
                    detail: "goalie",
                    filters: {
                      subject: page.player
                        ? `player-${page.player}`
                        : "personal",
                      game: page.game,
                    },
                  }),
              },
            ]
          : []),
        ...(teamDate
          ? [
              {
                name: "Team reviews",
                go: () => open({ name: "team", game: teamDate }),
              },
            ]
          : team && visit
            ? [
                {
                  name: team === "recordings" ? "Team film" : "Team reviews",
                  go: () =>
                    visit({ page: "findings", filters: { subject: team } }),
                },
              ]
            : []),
      ];
  const surface: Surface = {
    data,
    staff,
    color: props.color,
    logo: props.logo,
    tell: props.tell,
    guild: props.guild,
    reports: reports && { ...reports, links },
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
    work: visit && {
      disabled: !!(props.busy || props.offline),
      add(choice) {
        askPlan(choice);
        visit({ page: "plan" });
      },
    },
    open,
    report,
    reported,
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
          : linkOf(next);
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
      page.name === "scouting" ||
      page.name === "opponent" ||
      page.name === "meeting" ||
      page.name === "matchups" ||
      page.name === "match");
  if (whole)
    return (
      <div
        className="hone-prep"
        ref={root}
        tabIndex={-1}
        onClickCapture={press}
      >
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
  // Reviews, team findings, the players and one finding stand in one frame.
  const framed =
    page.name === "players" ||
    (allowed && (personal || page.name === "team" || page.name === "film"));
  return (
    <div
      className={
        framed ? "hone-review hone-reviews" : "app-content hone-review"
      }
      ref={root}
      tabIndex={-1}
      onClickCapture={press}
    >
      <link rel="stylesheet" href={styles} precedence="hone-review" />
      <fieldset className="hr-content" disabled={props.busy}>
        {framed ? (
          <PageBack
            onBack={back}
            disabled={props.busy}
            listed={personal ? undefined : pages?.fromHome}
          >
            <IconButton label="Back" variant="quiet" onClick={back}>
              <ChevronLeft size={22} aria-hidden />
            </IconButton>
          </PageBack>
        ) : (
          <header className="hr-heading">
            <PageBack onBack={back} disabled={props.busy}>
              <IconButton label="Back" variant="quiet" onClick={back}>
                <ChevronLeft size={22} aria-hidden />
              </IconButton>
            </PageBack>
            <h1>{allowed ? title(page, staff) : "Game review"}</h1>
            {staff && page.name === "scouting" && visit && (
              <Button
                variant="quiet"
                onClick={() => visit({ page: "video", detail: "scouting" })}
              >
                Scout games
              </Button>
            )}
          </header>
        )}
        {allowed ? (
          screen(page, surface, clip)
        ) : page.name === "players" && data.hone && data.plus ? (
          <ForCaptains surface={surface} />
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
            setReported(pending.id);
            if (page.name === "film") back();
          }}
        />
      )}
    </div>
  );
}
