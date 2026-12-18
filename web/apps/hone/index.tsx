import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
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
import { type HubData, honeEntry, honeHistory, honeQuery } from "./data";
import { Hub } from "./hub";
import styles from "./hub.css?url";

const Practice = lazy(async () => ({
  default: (await import("./practice")).Practice,
}));
const Review = lazy(async () => ({
  default: (await import("./review")).ReviewSurface,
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
  const entry = honeEntry(useSearch({ strict: false }));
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
  const [stack, go] = useReducer(
    honeHistory,
    entry.page === "hub" ? [] : [entry],
  );
  const { page = "hub", game, player, detail } = stack.at(-1) ?? {};
  const pane = useRef<HTMLDivElement>(null);
  const back = () => go("back");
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
  useLayoutEffect(() => {
    if (!page && page !== 0) return;
    pane.current?.closest(".app-page")?.scrollTo(0, 0);
  }, [page]);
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
  const dispute = (game: string) =>
    write({ action: "dispute", game, version: data.reviewVersions?.[game] });
  const screen = () => {
    if (
      typeof page === "number" ||
      page === "plan" ||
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
      (staff || page === "prep" || page === "review" || page === "team")
    )
      return (
        <Review
          data={data}
          staff={staff}
          start={page}
          game={game}
          player={player}
          clip={clip}
          onBack={back}
          practice={go}
          dispute={dispute}
        />
      );
    return (
      <Hub
        data={data}
        staff={staff}
        picker={picker}
        go={go}
        send={send}
        busy={busy}
      />
    );
  };
  return (
    <div ref={pane} className="hone-root">
      <link rel="stylesheet" href={styles} precedence="hone-hub" />
      <Suspense fallback={<Pending />}>{screen()}</Suspense>
    </div>
  );
}
