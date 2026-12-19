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
import { toast } from "../../../packages/ui/src";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import { endpoint, post, request } from "../../client";
import { Failure, Pending } from "../../ui";
import {
  type HubData,
  honeEntry,
  honeHistory,
  honeQuery,
  type Screen,
} from "./data";
import { Hub } from "./hub";
import { ReplayAccess } from "./replay/access";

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
  const hash = useLocation({ select: (l) => l.hash });
  const entry = honeEntry(useSearch({ strict: false }), hash);
  return (
    <Workspace
      key={JSON.stringify([props.team, props.guild, props.staff, entry])}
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
    bookmark,
  } = stack.at(-1) ?? {};
  const pane = useRef<HTMLDivElement>(null);
  const go = (page: Screen, detail?: string) =>
    navigate(
      (typeof page === "number" || page === "sessions") && detail !== undefined
        ? { page, detail }
        : (page === "review" || page === "scrimmages") && detail
          ? { page, game: detail }
          : page,
    );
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
    if (
      surface === "hub" ||
      surface === "video" ||
      surface === "scrimmages" ||
      surface === "replays"
    )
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
  const write = async (body: object) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    try {
      await client.cancelQueries({ queryKey: options.queryKey });
      const saved = await post<HubData>(url, guild, data.csrf, {
        team,
        ...body,
        requestId: crypto.randomUUID(),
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
  const send = (change: PracticeChange) =>
    write({ action: "practice", revision: data.practice.revision, change });
  const screen = () => {
    if (
      typeof page === "number" ||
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
          start={page}
          detail={detail}
          state={data.practice}
          staff={staff}
          send={send}
          busy={busy}
          onBack={back}
        />
      );
    if (
      data.plus &&
      (page === "replays" || (page === "scrimmages" && at !== undefined))
    ) {
      return (
        <Replays
          data={data}
          scrimmage={page === "scrimmages"}
          initialGame={game}
          at={at ?? 0}
          number={detail}
          onBack={back}
          bookmark={bookmark}
          practice={(page, detail, fromReplay) =>
            navigate({ page, detail, fromReplay })
          }
        />
      );
    }
    if (page === "scrimmages" && data.plus && data.scrimmages?.sessions.length)
      return (
        <Scrimmages
          history={data.scrimmages}
          replay={(game, at, number) =>
            navigate({
              page: "scrimmages",
              game,
              at,
              detail: String(number ?? ""),
            })
          }
          staff={staff}
          busy={busy}
          write={write}
          initialDate={game}
          initialNumber={detail}
          onBack={back}
        />
      );
    if (data.plus && staff && page === "video")
      return (
        <Film
          guild={guild}
          data={data}
          onBack={back}
          refresh={() => void query.refetch()}
        />
      );
    if (
      data.plus &&
      page !== "hub" &&
      page !== "video" &&
      page !== "replays" &&
      page !== "scrimmages" &&
      (staff || page === "prep" || page === "review" || page === "team")
    )
      return (
        <Review
          data={data}
          staff={staff}
          start={page}
          example={example}
          game={game}
          player={player}
          clip={clip}
          onBack={back}
          resume={resume}
          practice={(page, detail, fromReview) =>
            navigate({ page, detail, fromReview })
          }
          dispute={write}
        />
      );
    return (
      <Hub
        data={data}
        staff={staff}
        picker={picker}
        go={go}
        examples={(example) => navigate({ page: "review", example })}
        send={send}
        busy={busy}
      />
    );
  };
  return (
    <div ref={pane} className="hone-root">
      <ReplayAccess guild={guild} team={team} staff={staff}>
        <Suspense fallback={<Pending />}>{screen()}</Suspense>
      </ReplayAccess>
    </div>
  );
}
