import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Empty, IconButton } from "../../../../packages/ui/src";
import type { KitChange } from "../../../../src/team/coaching/learning-types";
import { PageBack } from "../../../shell/back";
import { Failure, Pending } from "../../../ui";
import type { HubData } from "../data";
import { Allowances } from "./allowances";
import { failure, readOptions, videoKey } from "./api";
import { Fixtures } from "./fixtures";
import { History, inProgress } from "./history";
import { ReplayColors } from "./replay-colors";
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

  function content() {
    if (!allowed) return <Empty>Game film is unavailable.</Empty>;
    if (query.error)
      return (
        <Failure
          error={failure(query.error, "Couldn’t load game film.")}
          retry={reload}
        />
      );
    if (!query.isFetchedAfterMount || !options) return <Pending />;
    const desk = {
      guild,
      data,
      options,
      busy,
      lock,
      refresh: reload,
      openReport,
    };
    return (
      <>
        <Allowances usage={options} />
        <div className="hv-grid">
          <div className="hv-fixtures hv-stack">
            <Fixtures
              scouting={scouting}
              key={JSON.stringify([
                options.month,
                options.enabled,
                options.livebarn,
                options.upload,
              ])}
              desk={desk}
              gameId={gameId}
              select={select}
              camera={camera}
            />
          </div>
          <div className="hv-stack hv-history">
            <ReplayColors
              data={data}
              save={save}
              busy={busy}
              fallback={heading}
            />
            <History desk={desk} />
          </div>
        </div>
      </>
    );
  }
  return (
    <div className="app-content hone-video">
      <link rel="stylesheet" href={styles} precedence="hone-video" />
      <header className="hv-line">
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
        <h1 ref={heading} tabIndex={-1}>
          Game film
        </h1>
        {allowed && !!options && (
          <IconButton
            label="Refresh"
            variant="quiet"
            disabled={busy || query.isFetching}
            onClick={reload}
          >
            <RotateCw size={18} aria-hidden />
          </IconButton>
        )}
      </header>
      {content()}
    </div>
  );
}
