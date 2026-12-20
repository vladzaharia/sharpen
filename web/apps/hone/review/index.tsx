import { ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  ConfirmDialog,
  Empty,
  IconButton,
  toast,
} from "../../../../packages/ui/src";
import { dayLabel } from "../../../team/format";
import { stopPlayback } from "../lesson";
import { Film } from "./findings";
import { Match, Matchups } from "./matchups";
import {
  disputeRequest,
  type Page,
  personalGame,
  type ReviewProps,
  type ReviewVisit,
  returnPage,
  reviewScope,
  type Surface,
} from "./model";
import { PlayerReview, Players, Preparation } from "./personal";
import styles from "./review.css?url";
import { Meeting, Opponent, Scouting } from "./scouting";
import { Brief, Team } from "./team";

function first({
  start,
  staff,
  game,
  player,
  data,
  example,
}: ReviewProps): Page {
  if (example) return example;
  switch (start) {
    case "prep":
      return { name: "prep" };
    case "review":
      if (staff && !player)
        return { name: "team", game: game ?? data.last?.id };
      return { name: "review", player: staff ? player : undefined, game };
    case "players":
      return player
        ? { name: "review", player, game }
        : { name: "players", game };
    case "scouting":
      return game ? { name: "meeting", game } : { name: "scouting" };
    default:
      return { name: start, game };
  }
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
      return "Opponent brief";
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
        <Brief surface={surface} phase={page.phase} />
      ) : (
        <Preparation surface={surface} />
      );
    case "team":
      return <Team surface={surface} game={page.game} />;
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
      return <Opponent surface={surface} id={page.id} />;
    case "meeting":
      return <Meeting surface={surface} game={page.game} />;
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
  const stack = useRef<readonly ReviewVisit[]>(resume?.history ?? []);
  const [view, show] = useState<ReviewVisit>(
    () => resume?.current ?? { page: first(props), top: 0 },
  );
  const [pending, ask] = useState<ReturnType<typeof personalGame>>();
  const [saving, save] = useState(false);
  const locked = useRef(false);
  const { page } = view;
  // A film row can refer to an earlier game than the one selected in My review.
  const request =
    pending &&
    disputeRequest(
      pending,
      personalGame(data, page.name === "review" ? page.game : pending.id),
    );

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
    element.closest(".app-page")?.scrollTo(0, view.top);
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
      page: returnPage(page, data, staff),
      top: element?.closest(".app-page")?.scrollTop ?? 0,
      focus,
    };
  }

  function open(next: Page) {
    stopPlayback();
    stack.current = [...stack.current, capture()];
    show({ page: next, top: 0 });
  }

  function back() {
    stopPlayback();
    const prior = stack.current.at(-1);
    if (!prior) return onBack();
    stack.current = stack.current.slice(0, -1);
    show(prior);
  }

  function report(game: string) {
    if (staff) return;
    const target = personalGame(data, game);
    if (!target) return;
    return () => {
      if (locked.current) return;
      stopPlayback();
      root.current?.querySelector("video")?.pause();
      ask(target);
    };
  }

  async function confirm() {
    if (!request || staff || locked.current) return;
    locked.current = true;
    save(true);
    try {
      if (await dispute(request)) {
        ask(undefined);
        if (page.name === "film") back();
        toast("Jersey reported.");
      }
    } catch {
      toast("Couldn’t report this jersey.", "error");
    } finally {
      locked.current = false;
      save(false);
    }
  }

  const surface: Surface = {
    data,
    learn: props.openFocus
      ? (detail) => {
          stopPlayback();
          props.openFocus?.(detail, {
            scope: reviewScope(props),
            history: stack.current,
            current: capture(),
          });
        }
      : undefined,
    staff,
    replay: props.openReplay
      ? (target) => {
          stopPlayback();
          props.openReplay?.(target, {
            scope: reviewScope(props),
            history: stack.current,
            current: capture(),
          });
        }
      : undefined,
    practice: (drill, detail) => {
      stopPlayback();
      practice(drill, detail, {
        scope: reviewScope(props),
        history: stack.current,
        current: capture(),
      });
    },
    open,
    report,
    select: (page) => show({ page, top: -1 }),
  };
  return (
    <div className="app-content hone-review" ref={root} tabIndex={-1}>
      <link rel="stylesheet" href={styles} precedence="hone-review" />
      <header className="hr-heading">
        <IconButton label="Back" variant="quiet" onClick={back}>
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
        <h1>{allowed ? title(page, staff) : "Game review"}</h1>
      </header>
      {allowed ? (
        screen(page, surface, clip)
      ) : (
        <Empty>Review unavailable</Empty>
      )}
      {pending && (
        <ConfirmDialog
          title="Wrong jersey?"
          tone="danger"
          confirm="Hide observations"
          onConfirm={confirm}
          busy={saving}
          disabled={!request}
          error={
            !request && !saving
              ? new Error("Review changed. Open it again.")
              : null
          }
          onClose={() => ask(undefined)}
        >
          <p>
            {dayLabel(pending.at)} · {pending.title}
          </p>
          <p>
            This removes your film observations and coaching for this game.
            Official stats stay unchanged.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
