import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  Clapperboard,
  Film,
  Hash,
  History as HistoryIcon,
  RotateCw,
  Shirt,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Action,
  Actions,
  type BlockProps,
  Button,
  IconButton,
} from "../../../../packages/ui/src";
import type { KitChange } from "../../../../src/team/coaching/learning-types";
import { PageBack } from "../../../shell/back";
import { Touches } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import type { HubData } from "../data";
import { PlusMark } from "../mark";
import { useWide } from "../replay/use-wide";
import { Allowances } from "./allowances";
import { failure, readOptions, videoKey } from "./api";
import css from "./desk.css?url";
import { Fixtures } from "./fixtures";
import { DeskStack, Say, Under } from "./frame";
import { History, inProgress } from "./history";
import { ReplayColors } from "./replay-colors";
import scoutCss from "./scout.css?url";
import { Table } from "./table";
import styles from "./video.css?url";

type Props = {
  scouting?: boolean;
  openReport?: (id: string) => void;
  guild: string;
  data: HubData;
  save: (body: KitChange) => Promise<boolean>;
  busy: boolean;
  onBack: () => void;
  refresh: () => void;
  gameId?: string;
  select: (id: string) => void;
  camera: (id: string) => void;
};
export function VideoDesk(props: Props) {
  return (
    <Workspace
      key={JSON.stringify([props.guild, props.data.team])}
      {...props}
    />
  );
}

function Workspace({
  scouting,
  openReport,
  guild,
  data,
  onBack,
  refresh,
  camera,
  gameId,
  select,
  save,
  busy: writing,
}: Props) {
  const { team } = data;
  const heading = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  const [working, lock] = useState(false);
  const busy = working || writing;
  const allowed = data.hone && data.plus && data.guildId === guild;
  const key = videoKey(guild, team);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => readOptions(guild, team, signal),
    enabled: allowed,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: !busy,
    refetchOnReconnect: !busy,
    refetchInterval: ({ state }) =>
      !busy && !state.error && state.data?.jobs.some(inProgress) ? 8000 : false,
  });
  const options = query.data;
  const running = useRef<string[]>([]);
  useEffect(() => {
    if (!options || !allowed) return;
    const current = options.jobs.filter(inProgress).map((j) => j.id);
    const changed = running.current.some((id) => !current.includes(id));
    running.current = current;
    if (changed) refresh();
  }, [options, allowed, refresh]);
  function reload() {
    refresh();
    void client.invalidateQueries({ queryKey: key, exact: true });
  }

  const wide = useWide();
  const land = useCallback(() => heading.current?.focus(), []);
  const refreshing = busy || query.isFetching;
  const ready = allowed && !query.error && query.isFetchedAfterMount && options;
  const desk = ready && {
    guild,
    data,
    options: ready,
    busy,
    lock,
    refresh: reload,
    openReport,
  };
  const open = data.corrections?.length ?? 0;
  const count = desk ? desk.options.jobs.length : 0;
  const fact = open ? `${open} to answer` : count ? String(count) : undefined;
  const rest = desk && (
    <div className="hone-desk hv-side" data-beside={wide || undefined}>
      <Allowances usage={desk.options} />
      <div className="hv-stack hv-history">
        <ReplayColors data={data} save={save} busy={busy} fallback={heading} />
        <History desk={desk} />
      </div>
      <Actions>
        <Action sign={<RotateCw />} disabled={refreshing} onClick={reload}>
          Refresh
        </Action>
      </Actions>
    </div>
  );
  const under: BlockProps | undefined =
    !wide && rest
      ? {
          id: "history",
          paint: "steel",
          shut: { sign: <HistoryIcon />, name: "Analysis history", fact },
          children: rest,
        }
      : undefined;
  return (
    <div className="hone-video hone-desk hv-desk">
      <link rel="stylesheet" href={styles} precedence="hone-video" />
      <Styles href={css} />
      <Styles href={scoutCss} />
      <PageBack onBack={onBack} disabled={busy}>
        <IconButton
          label="Back"
          variant="quiet"
          disabled={busy}
          onClick={onBack}
        >
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
      </PageBack>
      <h1 ref={heading} tabIndex={-1} className="sr-only" data-spoken>
        Game film
      </h1>
      <div className="hv-fixtures">
        {desk ? (
          <Under value={under}>
            <Fixtures
              scouting={scouting}
              key={JSON.stringify([
                desk.options.month,
                desk.options.enabled,
                desk.options.livebarn,
                desk.options.upload,
              ])}
              desk={desk}
              gameId={gameId}
              select={select}
              camera={camera}
              land={land}
            />
          </Under>
        ) : (
          <Waiting
            error={
              allowed && query.error
                ? failure(query.error, "Couldn’t load game film.")
                : undefined
            }
            closed={!allowed}
            retry={reload}
          />
        )}
      </div>
      {/* Held while the desk is read, so nothing moves or lies under the bar. */}
      {wide && (
        <Touches
          of={`film-${team}`}
          title="Analysis history"
          fact={fact}
          beside
        >
          {rest || (
            <div className="hone-desk hv-side" data-beside>
              <Actions>
                <Action
                  sign={<RotateCw />}
                  disabled={!allowed || refreshing}
                  onClick={reload}
                >
                  Refresh
                </Action>
              </Actions>
            </div>
          )}
        </Touches>
      )}
    </div>
  );
}

/** The desk before its game is known. */
function Waiting({
  error,
  closed,
  retry,
}: {
  error?: Error;
  closed: boolean;
  retry: () => void;
}) {
  const out = closed || !!error;
  return (
    <DeskStack
      open="film"
      onOpen={() => {}}
      blocks={[
        {
          id: "film",
          paint: out ? "steel" : "plus",
          shut: { sign: <Film />, name: "Game film" },
          opened: { sign: <PlusMark tag />, name: "Game film" },
          children: (
            <>
              <Table form={error ? "torn" : closed ? undefined : "ghost"} />
              {out ? (
                <div role={error && "alert"}>
                  <Say lines={[closed ? "Not available" : "Didn’t load"]} />
                </div>
              ) : (
                <>
                  <p className="sr-only" role="status">
                    Loading game film
                  </p>
                  <span className="hv-ghost" data-word aria-hidden />
                </>
              )}
              <div className="hv-go">
                {out ? (
                  <>
                    <p className="hv-note">
                      {closed ? "Game film is unavailable." : error?.message}
                    </p>
                    {!closed && (
                      <Button variant="primary" size="big" onClick={retry}>
                        <RotateCw aria-hidden />
                        Try again
                      </Button>
                    )}
                  </>
                ) : (
                  <div className="hv-main" aria-hidden>
                    <span className="hv-ghost" />
                    <span className="hv-ghost" />
                  </div>
                )}
              </div>
            </>
          ),
        },
        ...(out
          ? []
          : [
              { id: "jerseys", sign: <Shirt />, name: "Jerseys" },
              { id: "numbers", sign: <Hash />, name: "Numbers" },
              { id: "send", sign: <Clapperboard />, name: "Check video" },
            ].map(({ id, ...shut }) => ({
              id,
              paint: "snow" as const,
              shut,
              children: null,
            }))),
      ]}
    />
  );
}
