import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "@tanstack/react-router";
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { Button, Empty, toast } from "../../../packages/ui/src";
import type { LearningJump } from "../../../src/team/coaching/learning-types";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import {
  clipSources,
  profiles,
} from "../../../src/team/coaching/practice-reads";
import { endpoint, post, request } from "../../client";
import { Failure, Pending } from "../../ui";
import { usePhone } from "../device/context";
import {
  type HubData,
  honeEntry,
  honeHistory,
  honeQuery,
  type Screen,
} from "./data";
import { Hub } from "./hub";
import { draftExample, learningVisit } from "./learning";
import { ReplayAccess } from "./replay/access";
import { type Origin, saveOrigin } from "./return";
import type { FilmExample, ReviewProps } from "./review/model";
import { WatchTraining } from "./watch";

const Focus = lazy(async () => ({
  default: (await import("./focus")).FilmFocus,
}));
const Learn = lazy(async () => ({
  default: (await import("./learn")).Learn,
}));
const Away = lazy(async () => ({
  default: (await import("./away")).TrainAway,
}));
const Practice = lazy(async () => ({
  default: (await import("./practice")).Practice,
}));
const Review = lazy(async () => ({
  default: (await import("./review")).ReviewSurface,
}));
const Scrimmages = lazy(async () => ({
  default: (await import("./scrimmages")).Scrimmages,
}));
const Replays = lazy(async () => ({
  default: (await import("./replay")).Replays,
}));
const Film = lazy(async () => ({
  default: (await import("./video")).VideoDesk,
}));

type Props = {
  guild: string;
  team: string;
  staff: boolean;
  picker?: ReactNode;
};

export function Hone(props: Props) {
  const {
    hash,
    state: { honeVisit },
  } = useLocation();
  const entry = honeEntry(useSearch({ strict: false }), hash);
  return (
    <Workspace
      key={JSON.stringify([
        props.team,
        props.guild,
        props.staff,
        entry,
        honeVisit,
      ])}
      {...props}
      entry={entry}
    />
  );
}

function Workspace({
  guild,
  team,
  staff,
  picker,
  entry,
}: Props & { entry: ReturnType<typeof honeEntry> }) {
  const options = honeQuery(guild, team, staff);
  const query = useQuery(options);
  const client = useQueryClient();
  const phone = usePhone();
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [stack, navigate] = useReducer(
    honeHistory,
    entry.page === "hub"
      ? []
      : entry.page === "scrimmages" && entry.at !== undefined
        ? [
            { page: "scrimmages", game: entry.game, detail: entry.detail },
            entry,
          ]
        : [entry],
  );
  const {
    page = "hub",
    at,
    game,
    player,
    detail,
    example,
    resume,
    playerView,
    bookmark,
    resource,
    followMine,
  } = stack.at(-1) ?? {};
  const pane = useRef<HTMLDivElement>(null);
  const [origins, remember] = useState<Origin[]>([]);
  function leave() {
    const current = saveOrigin(pane.current);
    // A menu or incoming link can start more than one level deep without
    // visiting the hub. Store the return point at the actual visit depth.
    remember((previous) => {
      const points = previous.slice(0, stack.length);
      points[stack.length] = current;
      return points;
    });
  }
  const go = (page: Screen, detail?: string, player?: string) => {
    leave();
    navigate(
      page === "hub"
        ? "hub"
        : page === "review" ||
            page === "players" ||
            page === "replays" ||
            page === "scrimmages" ||
            page === "team"
          ? { page, game: detail, player }
          : { page, detail },
    );
  };
  const back = () => navigate("back");
  const data = query.data;
  const url = staff ? "/api/gameday/hone" : "/api/player/hone";
  const clip = useCallback(
    async (id: string, signal: AbortSignal) => {
      const media = await request(
        endpoint(`${url}/clip`, guild, { team, id }),
        { signal },
        guild,
      );
      return media.blob();
    },
    [guild, url, team],
  );
  const surface = page === "scrimmages" && at !== undefined ? "replays" : page;
  useLayoutEffect(() => {
    // Practice and Review restore their own scroll positions.
    if (surface === "focus" || surface === "video" || surface === "replays")
      pane.current?.closest(".app-page")?.scrollTo(0, 0);
  }, [surface]);
  if (query.error)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  if (
    !query.isFetchedAfterMount ||
    !data ||
    data.guildId !== guild ||
    data.team !== team
  )
    return <Pending />;
  const write = async (
    body: object,
    requestId = crypto.randomUUID() as string,
  ) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    try {
      await client.cancelQueries({ queryKey: options.queryKey });
      const saved = await post<HubData>(url, guild, data.csrf, {
        team,
        ...body,
        requestId,
      });
      client.setQueryData(options.queryKey, saved);
      return true;
    } catch (error) {
      toast(
        error instanceof Error ? error.message : "Couldn’t save changes.",
        "error",
      );
      await query.refetch();
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const send = async (change: PracticeChange) => {
    const saved = await write(
      {
        action: "practice",
        revision: data.practice.revision,
        change,
      },
      change.op === "watch" ? change.result.id : undefined,
    );
    if (saved && phone?.native) phone.refresh();
    return saved;
  };
  const jump = (e: LearningJump, study?: string) => {
    leave();
    navigate(learningVisit(e, study));
  };
  const shared = {
    data,
    jump,
    staff,
    go,
    busy,
    send,
    origin: origins[stack.length],
    examples: (example: FilmExample) => {
      leave();
      navigate({ page: "review", example });
    },
  };
  const home = (
    <Hub
      {...shared}
      picker={picker}
      visit={(target) => {
        leave();
        navigate(target);
      }}
    />
  );
  const plus = data.plus && data.hone;
  const review = (
    target: Pick<
      ReviewProps,
      "data" | "game" | "player" | "example" | "reports" | "opponentRef"
    >,
    start: ReviewProps["start"] = "review",
  ) => (
    <Review
      {...target}
      staff={staff}
      start={start}
      busy={busy}
      clip={clip}
      onBack={back}
      resume={resume}
      openVisit={(target, fromReview) => navigate({ ...target, fromReview })}
      practice={(page, detail, fromReview) =>
        navigate({ page, detail, fromReview })
      }
      dispute={write}
    />
  );
  const screen = () => {
    // Old bookmarks and widget links must follow the current app’s role.
    if (staff && (page === "log" || page === "away")) return home;
    if (page === "focus") {
      if (!plus || !data.learning) return home;
      return (
        <Focus
          data={data}
          staff={staff}
          detail={detail}
          recording={game}
          busy={busy}
          save={write}
          jump={jump}
          go={go}
          choose={(choose, recording) => navigate({ choose, recording })}
          onBack={back}
        />
      );
    }
    const goalie =
      page === "goalies" ||
      ((page === "library" || page === "onice") && detail === "goalie");
    const netReview = plus && profiles(data, staff, true).length > 0;
    if (page === "watch" && !clipSources(data, staff).length) return home;
    if (
      (page === "goalies" && detail === "findings" && netReview) ||
      page === "path" ||
      page === "findings" ||
      page === "coaching" ||
      page === "watch"
    ) {
      if (
        !plus &&
        (page === "findings" || page === "coaching" || page === "watch")
      )
        return home;
      return (
        <Learn
          key={page}
          review={review}
          {...shared}
          filters={stack.at(-1)?.filters ?? {}}
          change={(filter) => navigate({ filter })}
          page={page}
          detail={detail}
          onBack={back}
        />
      );
    }
    if (
      typeof page === "number" ||
      page === "onice" ||
      page === "goalies" ||
      page === "plan" ||
      page === "skate" ||
      page === "sessions" ||
      page === "library" ||
      page === "log" ||
      page === "shared" ||
      page === "basics"
    )
      return (
        <Practice
          learning={plus ? data.learning : undefined}
          start={
            page === "goalies"
              ? detail === "basics"
                ? "basics"
                : "onice"
              : page
          }
          goalie={goalie}
          goalieReview={netReview ? () => go("goalies", "findings") : undefined}
          offIce={plus && !staff ? () => go("away", "goalie") : undefined}
          detail={detail}
          origin={shared.origin}
          skills={stack.at(-1)?.filters?.skills}
          explore={(skills, next, detail) => {
            navigate({ filter: { skills } });
            go(next, detail);
          }}
          state={data.practice}
          staff={staff}
          send={send}
          busy={busy}
          onBack={back}
        />
      );
    if (page === "away" && plus)
      return (
        <Away
          data={data}
          receivedAt={query.dataUpdatedAt}
          resume={stack.at(-1)?.filters?.away}
          ice={(id, away) => {
            navigate({ filter: { away } });
            go("path", id);
          }}
          detail={detail}
          busy={busy}
          send={send}
          onBack={back}
        />
      );
    if (
      plus &&
      (page === "replays" || (page === "scrimmages" && at !== undefined))
    ) {
      return (
        <Replays
          data={data}
          staff={staff}
          scrimmage={page === "scrimmages"}
          initialGame={game}
          at={at ?? 0}
          number={detail}
          playerView={playerView}
          onBack={back}
          bookmark={bookmark}
          learn={(detail, fromReplay) =>
            navigate({ page: "focus", detail, fromReplay })
          }
          practice={(page, detail, fromReplay) =>
            navigate({ page, detail, fromReplay })
          }
        />
      );
    }
    if (page === "scrimmages" && plus && data.scrimmages?.sessions.length)
      return (
        <Scrimmages
          history={data.scrimmages}
          reviews={data.reviews}
          guild={data.guildId}
          origin={origins[stack.length]}
          initialFollow={followMine}
          versions={data.reviewVersions}
          dispute={write}
          guide={data.learning}
          resource={resource}
          openResource={(fromScrimmage, destination) => {
            leave();
            navigate({ fromScrimmage, destination });
          }}
          staff={staff}
          busy={busy}
          write={write}
          initialDate={game}
          initialNumber={detail}
          onBack={back}
        />
      );
    if (plus && staff && page === "video")
      return (
        <Film
          guild={guild}
          data={data}
          onBack={back}
          refresh={() => void query.refetch()}
          save={write}
          busy={busy}
        />
      );
    if (
      plus &&
      page !== "hub" &&
      page !== "away" &&
      page !== "video" &&
      page !== "replays" &&
      page !== "scrimmages" &&
      (staff || page === "prep" || page === "review" || page === "team")
    ) {
      const selected =
        page === "example" ? draftExample(data, staff, game, detail) : example;
      if (page === "example" && !selected)
        return (
          <div className="app-content">
            <Empty>Clip unavailable</Empty>
            <Button onClick={back}>Back</Button>
          </div>
        );
      return review(
        {
          data,
          example: selected,
          opponentRef:
            page === "scouting" || page === "matchups" ? detail : undefined,
          game: page === "example" ? selected?.game : game,
          player,
        },
        page === "example" ? "review" : page,
      );
    }
    return home;
  };
  return (
    <div ref={pane} className="hone-root">
      <ReplayAccess guild={guild} team={team} staff={staff}>
        <WatchTraining data={data} staff={staff} send={send} busy={busy}>
          <Suspense fallback={<Pending />}>{screen()}</Suspense>
        </WatchTraining>
      </ReplayAccess>
    </div>
  );
}
