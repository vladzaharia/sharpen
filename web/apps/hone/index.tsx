import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { refusalWords } from "../../../packages/ui/src/states";
import { REVIEWS, TRAINING } from "../../../src/copy";
import { trainingName } from "../../../src/shell/level";
import type { LearningJump } from "../../../src/team/coaching/learning-types";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import {
  clipSources,
  hasReview,
  positionView,
  profiles,
} from "../../../src/team/coaching/practice-reads";
import { keyOf } from "../../../src/team/coaching/report-key";
import { isMetric } from "../../../src/team/coaching/topics";
import { ApiError, endpoint, post, request } from "../../client";
import { useSignal } from "../../offline/signal";

import { clock } from "../../team/format";
import { Failure } from "../../ui";
import { usePhone } from "../device/context";
import { scrollerOf } from "../scroller";
import { setClubZone } from "./club-zone";
import { firstSession, type HubData, honeQuery, type Screen } from "./data";
import { DateWaiting } from "./date/waiting";
import { type FilmTrouble, troubleOf } from "./film/playhead";
import { Hub } from "./hub";
import { startNow } from "./hub/drill";
import { OverviewWaiting } from "./hub/overview-waiting";
import { draftExample, learningVisit } from "./learning";
import { TrainingUnread } from "./library-unread";
import { dated, filmLink, viewPosition } from "./links";
import { useHoneHistory } from "./navigation";
import { HonePages } from "./pages";
import { PlayersWaiting } from "./players/waiting";
import { RateProvider } from "./rated";
import { ReplayAccess } from "./replay/access";
import { Drawings } from "./replay/drawings";
import { readReplayFile } from "./replay/media";
import { FilmSides } from "./replay/sides";
import { resultsQuery } from "./results";
import type { FilmExample, ReviewProps } from "./review/model";
import { ClipGone, FindingsWaiting, findingsAt } from "./review/waiting";
import { inReviews } from "./reviews/model";
import { ReviewsWaiting } from "./reviews/waiting";
import { HoneWaiting } from "./waiting";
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
const DatePage = lazy(async () => ({
  default: (await import("./date")).DatePage,
}));
const Reviews = lazy(async () => ({
  default: (await import("./reviews")).Reviews,
}));
const PlayersPage = lazy(async () => ({
  default: (await import("./players")).PlayersPage,
}));
const NoScrimmage = lazy(async () => ({
  default: (await import("./date/none")).NoScrimmage,
}));
const IceFilm = lazy(async () => ({
  default: (await import("./ice")).IceFilm,
}));
const Replays = lazy(async () => ({
  default: (await import("./replay")).Replays,
}));
const Camera = lazy(async () => ({
  default: (await import("./video/camera")).Camera,
}));
const Privacy = lazy(async () => ({
  default: (await import("./privacy")).PrivacyPage,
}));
const Film = lazy(async () => ({
  default: (await import("./video")).VideoDesk,
}));

type Says = {
  inlineFailure?: boolean;
  /** `trouble` where the change never came to an answer. */
  failed?: (message: string, trouble?: FilmTrouble, error?: Error) => void;
  /** After the change that is on its way, instead of not at all. */
  wait?: boolean;
  /** Asked right before it is sent, of what is kept by then. */
  when?: (practice: HubData["practice"]) => boolean;
};

type Props = {
  guild: string;
  team: string;
  staff: boolean;
  /** What the menu calls this place before the team’s page is read. */
  name?: string;
  /** The team's own color. */
  color?: string;
  logo?: string | null;
};

export function Hone(props: Props) {
  const root = useLocation({ select: (location) => location.state.honeVisit });
  return (
    <Workspace
      key={JSON.stringify([props.team, props.guild, props.staff, root])}
      {...props}
    />
  );
}

function Workspace({ guild, team, staff, name, color, logo }: Props) {
  const options = honeQuery(guild, team, staff);
  const query = useQuery(options);
  const client = useQueryClient();
  const phone = usePhone();
  const locked = useRef<Promise<void>>(undefined);
  const [busy, setBusy] = useState(false);
  const signal = useSignal();
  const {
    visit: asked,
    navigate,
    select: choose,
    back,
    pane,
    origin,
    nested,
  } = useHoneHistory(guild, team, query.data?.practice.self?.id);
  // Another choice on a page that Reviews opened stays on that page.
  const inside = asked.inside ? asked.page : undefined;
  const view = asked.inside;
  const select = useCallback<typeof choose>(
    (next, how) =>
      choose(next.page === inside ? { ...next, inside: view } : next, how),
    [choose, inside, view],
  );
  const visit = useMemo(() => inReviews(asked, staff), [asked, staff]);
  setClubZone(query.data?.timeZone);
  // The dates wear crests and results: they are asked for beside the team's page, not after it.
  const dates = visit.page === "reviews" || visit.page === "date";
  useEffect(() => {
    if (dates) void client.prefetchQuery(resultsQuery(guild, team, staff));
  }, [client, dates, guild, team, staff]);
  const {
    page,
    at,
    game,
    player,
    detail,
    example,
    resume,
    playerView,
    bookmark,
    filters,
  } = visit;
  const go = (page: Screen, detail?: string, player?: string) => {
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
  const requested = viewPosition(visit, query.data);
  const data = useMemo(
    () => query.data && positionView(query.data, staff, requested),
    [query.data, staff, requested],
  );
  useEffect(() => {
    if (
      !query.isFetchedAfterMount ||
      !data?.hone ||
      !data.plus ||
      data.guildId !== guild ||
      data.team !== team ||
      game ||
      (detail !== undefined && page !== "scrimmages") ||
      nested.current
    )
      return;
    // The first result can change between opening a page and sharing it.
    const first =
      page === "replays"
        ? data.replays?.[0]?.id
        : page === "scrimmages"
          ? firstSession(data, detail)
          : undefined;
    if (first) select({ ...visit, game: first }, "replace");
  }, [
    query.isFetchedAfterMount,
    data,
    guild,
    team,
    game,
    detail,
    nested.current,
    page,
    select,
    visit,
  ]);
  const url = staff ? "/api/gameday/hone" : "/api/player/hone";
  const clip = useCallback(
    async (id: string, signal: AbortSignal) => {
      const media = await request(
        endpoint(`${url}/clip`, guild, { team, id }),
        { signal },
        guild,
      );
      return readReplayFile(media, "clip", signal);
    },
    [guild, url, team],
  );
  const surface = page === "scrimmages" && at !== undefined ? "replays" : page;
  useLayoutEffect(() => {
    // Practice and Review restore their own scroll positions.
    if (
      surface === "focus" ||
      surface === "video" ||
      surface === "camera" ||
      surface === "replays"
    )
      scrollerOf(pane.current)?.scrollTo(0, 0);
  }, [surface, pane]);
  const retry = () => void query.refetch();
  const read = data?.guildId === guild && data.team === team;
  const training =
    typeof page === "number" ||
    page === "onice" ||
    page === "goalies" ||
    page === "plan" ||
    page === "skate" ||
    page === "sessions" ||
    page === "library" ||
    page === "log" ||
    page === "shared" ||
    page === "basics";
  // Workouts, the skill plan and ice training, a running session with it, keep what was read
  // when a newer read does not come, unless refused.
  const refused = query.error instanceof ApiError && query.error.status < 500;
  const kept =
    (page === "away" || page === "development" || training) && read && !refused;
  const findings = findingsAt(visit, staff);
  const waiting =
    page === "date" ? (
      <DateWaiting visit={visit} onBack={back} />
    ) : page === "reviews" ? (
      <ReviewsWaiting visit={visit} staff={staff} onBack={back} />
    ) : page === "players" ? (
      <PlayersWaiting visit={visit} onBack={back} />
    ) : findings ? (
      <FindingsWaiting head={findings} onBack={back} />
    ) : page === "hub" && name === trainingName("plus") ? (
      <OverviewWaiting staff={staff} />
    ) : (
      <HoneWaiting
        back={page === "hub" ? undefined : back}
        film={surface === "replays"}
      />
    );
  // The addendum is a read of its own: it does not wait for the team’s page.
  if (page === "privacy")
    return (
      <div className="hone-root">
        <Suspense fallback={<HoneWaiting back={back} />}>
          <Privacy
            guild={guild}
            staff={staff}
            csrf={query.data?.csrf}
            onBack={back}
          />
        </Suspense>
      </div>
    );
  if (query.error && !kept)
    return (
      <TrainingUnread
        {...{ visit, staff, retry, back }}
        error={query.error}
        product={
          query.data
            ? trainingName(query.data.plus ? "plus" : "basic")
            : (name ?? TRAINING)
        }
        choose={(next) =>
          go(page === "library" || page === "log" ? "onice" : page, next)
        }
      />
    );
  if (!query.isFetchedAfterMount || !data || !read) return waiting;
  const write = async (
    body: object | ((kept: HubData) => object),
    requestId = crypto.randomUUID() as string,
    { inlineFailure = false, failed, wait, when }: Says = {},
  ) => {
    while (locked.current) {
      if (!wait) return false;
      await locked.current;
    }
    const kept = client.getQueryData<HubData>(options.queryKey) ?? data;
    if (when && !when(kept.practice)) return false;
    let free = () => {};
    locked.current = new Promise((resolve) => {
      free = resolve;
    });
    setBusy(true);
    try {
      await client.cancelQueries({ queryKey: options.queryKey });
      const saved = await post<HubData>(url, guild, data.csrf, {
        team,
        ...(typeof body === "function" ? body(kept) : body),
        requestId,
      });
      client.setQueryData(options.queryKey, saved);
      return true;
    } catch (error) {
      // A refusal is the server's answer; anything else may be the signal.
      const refused = error instanceof ApiError && !error.foreign;
      const trouble = refused ? undefined : troubleOf(error, navigator.onLine);
      const message = refusalWords(error);
      // A page that says it itself, with a way on, is not talked over.
      if (failed) failed(message, trouble, error as Error);
      else if (!inlineFailure) toast(message, "error");
      // Without a signal the read waits for one, and must not hold the page.
      if (trouble) void query.refetch();
      else await query.refetch();
      return false;
    } finally {
      locked.current = undefined;
      setBusy(false);
      free();
    }
  };
  const send = async (change: PracticeChange, id?: string, says?: Says) => {
    const saved = await write(
      // As it is kept now: an Undo comes from before the change it takes back.
      ({ practice }) => ({
        action: "practice",
        revision: practice.revision,
        change,
      }),
      change.op === "watch" ? change.result.id : id,
      says,
    );
    if (saved && phone?.native) phone.refresh();
    return saved;
  };
  const jump = (e: LearningJump, study?: string) => {
    navigate(learningVisit(e, study));
  };
  const shared = {
    data,
    color,
    logo,
    jump,
    staff,
    go,
    busy,
    send,
    origin,
    visit: navigate,
    examples: (example: FilmExample) => {
      navigate({ page: "review", example });
    },
  };
  const home = <Hub {...shared} />;
  const plus = data.plus && data.hone;
  const usual = query.data?.practice.position ?? query.data?.practice.usual;
  const reviewPositions =
    page === "findings" &&
    !staff &&
    plus &&
    usual &&
    query.data &&
    (data.practice.position !== usual ||
      hasReview(query.data, usual === "goalie" ? "skater" : "goalie")) ? (
      <Slab
        label="Position"
        buttons
        disabled={busy}
        value={data.practice.position ?? usual}
        options={[
          { value: "skater", label: "Skater" },
          { value: "goalie", label: "Goalie" },
        ]}
        onChange={(detail) => select({ page: "findings", detail })}
      />
    ) : null;
  const drawings = {
    surface: { data, tell: write, busy, guild: data.guildId },
    staff: !!staff,
  };
  const review = (
    target: Pick<
      ReviewProps,
      "data" | "game" | "player" | "example" | "reports" | "opponentRef"
    >,
    start: ReviewProps["start"] = "review",
  ) => (
    <Drawings value={drawings}>
      <Review
        {...target}
        staff={staff}
        color={color}
        logo={logo}
        start={start}
        move={visit.move}
        choice={{ spacing: filters?.spacing, teamNote: filters?.teamNote }}
        prep={
          page === "prep"
            ? { phase: visit.phase, key: isMetric(detail) ? detail : undefined }
            : page === "team"
              ? { key: isMetric(detail) ? detail : undefined }
              : start === "team" && isMetric(filters?.topic)
                ? { key: filters.topic }
                : undefined
        }
        busy={busy}
        offline={!signal.on}
        clip={clip}
        onBack={back}
        resume={resume}
        openVisit={(target, fromReview) => navigate({ ...target, fromReview })}
        practice={(page, detail, fromReview, run) =>
          navigate({ page, detail, fromReview, run })
        }
        dispute={write}
        tell={write}
        guild={data.guildId}
      />
    </Drawings>
  );
  const club =
    filters?.subject?.startsWith("club-") && staff && page === "watch"
      ? data.evidence?.scouts.find(
          (s) => keyOf(s.id) === filters.subject?.slice(5),
        )
      : undefined;
  const screen = () => {
    // Old bookmarks and widget links must follow the current app’s role.
    if (staff && (page === "log" || page === "away" || page === "development"))
      return home;
    const both =
      !staff &&
      !!usual &&
      !!query.data &&
      hasReview(query.data, "goalie") &&
      hasReview(query.data, "skater");
    if (page === "reviews") {
      if (!plus) return home;
      return (
        <Drawings value={drawings}>
          <Reviews
            data={data}
            staff={staff}
            visit={visit}
            busy={busy}
            offline={!signal.on}
            both={both}
            logo={logo ?? undefined}
            origin={origin}
            clip={clip}
            send={send}
            change={(next) => select(next, "replace")}
            go={navigate}
            onBack={back}
          />
        </Drawings>
      );
    }
    // Scrimmages without a chosen one are the date of the first.
    const first =
      page === "scrimmages" && plus && at === undefined
        ? (game ?? firstSession(data, detail))
        : undefined;
    if (page === "date" || first) {
      if (!plus || !(first ?? game)) return home;
      return (
        <Drawings value={drawings}>
          <DatePage
            data={data}
            staff={staff}
            visit={first ? dated({ ...visit, game: first }) : visit}
            busy={busy}
            offline={!signal.on}
            both={both}
            color={color}
            logo={logo}
            origin={origin}
            clip={clip}
            write={write}
            change={(next) => select(next, "replace")}
            go={navigate}
            onBack={back}
          />
        </Drawings>
      );
    }
    // One player by a skating move keeps the page that reads their skating. With a date it is
    // the date's page: `dated` sees to it.
    if (page === "players" && !(player && visit.move)) {
      if (!plus) return home;
      return (
        <Drawings value={drawings}>
          <PlayersPage
            data={data}
            staff={staff}
            visit={visit}
            busy={busy}
            offline={!signal.on}
            color={color}
            logo={logo}
            origin={origin}
            clip={clip}
            write={write}
            change={(next) => select(next, "replace")}
            go={navigate}
            onBack={back}
          />
        </Drawings>
      );
    }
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
          start={(i, detail) => startNow({ visit: navigate, go }, i, detail)}
          onBack={back}
        />
      );
    }
    const goalie =
      data.practice.position === "goalie" ||
      visit.role === "goalie" ||
      page === "goalies" ||
      ((page === "library" || page === "onice") && detail === "goalie");
    const netReview = plus && profiles(data, staff, true).length > 0;
    if (
      (page === "goalies" && detail === "findings" && plus) ||
      page === "development" ||
      page === "path" ||
      page === "findings" ||
      page === "coaching" ||
      page === "watch"
    ) {
      if (
        !plus &&
        (page === "findings" ||
          page === "coaching" ||
          page === "watch" ||
          page === "development")
      )
        return home;
      return (
        <Learn
          key={page}
          review={review}
          reviewPositions={reviewPositions}
          {...shared}
          filters={
            club ? { ...filters, subject: `scout-${club.id}` } : (filters ?? {})
          }
          change={(filter) => navigate({ filter })}
          page={page}
          detail={detail}
          onBack={back}
        />
      );
    }
    if (training)
      return (
        <Practice
          plus={plus}
          learning={plus ? data.learning : undefined}
          film={plus ? { data, open: (card) => go("focus", card) } : undefined}
          steps={plus && staff}
          player={plus && !staff ? shared : undefined}
          nextIce={
            data.next ? { ...data.next, timeZone: data.timeZone } : undefined
          }
          now={data.now}
          watch={(jump) => navigate(learningVisit(jump))}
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
          run={visit.run}
          origin={shared.origin}
          skills={filters?.skills}
          explore={(skills, next, detail) => {
            navigate({ page: next, detail }, { skills });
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
          key={JSON.stringify([detail, visit.role])}
          data={data}
          receivedAt={query.dataUpdatedAt}
          role={visit.role ?? data.practice.position}
          resume={filters?.away}
          stale={
            query.error ? (
              <Failure
                error={`Not updated since ${clock(query.dataUpdatedAt / 1000)}`}
                retry={retry}
              />
            ) : undefined
          }
          ice={(id, away) => {
            navigate({ page: "path", detail: id }, { away });
          }}
          detail={detail}
          busy={busy}
          send={send}
          onBack={back}
        />
      );
    if (page === "ice")
      return plus ? (
        <IceFilm
          guild={guild}
          team={team}
          staff={staff}
          session={detail}
          camera={(detail) => navigate({ page: "camera", detail })}
          select={(detail) => select({ page: "ice", detail }, "replace")}
          refresh={async () => {
            await query.refetch({ throwOnError: true });
          }}
          watch={(game, at, number, color) =>
            navigate({
              page: "replays",
              game,
              at,
              ...(number !== undefined &&
                color !== undefined && {
                  detail: `${number}.${color}`,
                  playerView: true,
                }),
            })
          }
          onBack={back}
        />
      ) : (
        home
      );
    if (
      plus &&
      (page === "replays" || (page === "scrimmages" && at !== undefined))
    ) {
      return (
        <FilmSides
          value={{
            sides: data.filmSides,
            save: data.filmSides
              ? (game, side) => write({ action: "film-side", game, side })
              : undefined,
            busy,
          }}
        >
          <Replays
            data={data}
            staff={staff}
            tell={write}
            busy={busy}
            scrimmage={page === "scrimmages"}
            initialGame={game}
            // A scrimmage has no other games: its way on is its date.
            select={(game) =>
              select(
                page === "scrimmages"
                  ? { page: "scrimmages", game: visit.game }
                  : { page: "replays", game },
              )
            }
            at={at ?? 0}
            number={detail}
            playerView={playerView}
            draw={visit.draw}
            onBack={back}
            bookmark={bookmark}
            addFilm={staff && plus ? () => go("video") : undefined}
            learn={(detail, fromReplay) =>
              navigate({ page: "focus", detail, fromReplay })
            }
            practice={(page, detail, fromReplay) =>
              navigate({ page, detail, fromReplay })
            }
          />
        </FilmSides>
      );
    }
    if (page === "scrimmages" && plus)
      return (
        <NoScrimmage staff={staff} busy={busy} go={navigate} onBack={back} />
      );
    if (page === "camera")
      return plus ? (
        <Camera
          guild={guild}
          gameId={game}
          sessionId={detail}
          visit={navigate}
          data={data}
          staff={staff}
          go={go}
          onBack={back}
          refresh={() => query.refetch()}
        />
      ) : (
        home
      );
    if (plus && staff && page === "video")
      return (
        <Film
          scouting={detail === "scouting"}
          openReport={(id) => go("scouting", keyOf(id))}
          guild={guild}
          data={data}
          gameId={game}
          select={(game) => select({ page: "video", game })}
          onBack={back}
          refresh={() => void query.refetch()}
          camera={(game) => navigate({ page: "camera", game })}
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
        visit.film !== undefined
          ? filmLink(data, staff, visit)
          : page === "example"
            ? draftExample(data, staff, game, detail)
            : example;
      if ((page === "example" || visit.film !== undefined) && !selected)
        return (
          <ClipGone
            onBack={back}
            act={
              clipSources(data, staff).length > 0
                ? {
                    label: "View remaining clips",
                    go: () => select({ page: "reviews" }, "replace"),
                  }
                : { label: REVIEWS, go: () => navigate("reviews") }
            }
          />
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
      <ReplayAccess
        guild={guild}
        team={team}
        staff={staff}
        data={query.data}
        clip={clip}
        csrf={query.data?.csrf}
      >
        <RateProvider data={data} guild={guild} team={team} staff={staff}>
          <WatchTraining data={data} staff={staff} send={send} busy={busy}>
            <HonePages.Provider value={nested}>
              <Suspense fallback={waiting}>{screen()}</Suspense>
            </HonePages.Provider>
          </WatchTraining>
        </RateProvider>
      </ReplayAccess>
    </div>
  );
}
