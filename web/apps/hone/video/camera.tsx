import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Checkbox,
  Empty,
  Field,
  Form,
  IconButton,
  ListRow,
  Options,
  Progress,
  RowList,
  SelectField,
} from "../../../../packages/ui/src";
import { KIND_NAMES } from "../../../../src/copy";
import { goalieVideoCredits } from "../../../../src/credits/catalog";
import {
  inSession,
  splitOffset,
} from "../../../../src/team/coaching/camera-clock";
import { goalieQuestions } from "../../../../src/team/coaching/goalie-questions";
import { teachingSetup } from "../../../../src/team/coaching/reads";
import { topics } from "../../../../src/team/coaching/topics";
import type { GoalieOptions } from "../../../../src/team/coaching/video-api";
import { appHref, get, workspaceKey } from "../../../client";
import { useSignal } from "../../../offline/signal";
import { PageBack } from "../../../shell/back";
import { Failed, useFailedPaint } from "../../../shell/failed";
import { Place } from "../../../shell/place";
import { Failure, Pending, when } from "../../../ui";
import { ExternalLink } from "../../../workspace";
import { CostLine, useAccount, useClub } from "../cost-sheet";
import { clock, type HubData, type Screen, type Visit } from "../data";
import { plusPaint } from "../film";
import { fixtureOf } from "../replay/paired";
import { cameraPath, uploadVideo } from "../upload";
import { failure } from "./api";
import { inProgress } from "./history";
import { duration, inspectSources } from "./media";
import {
  assignment,
  cameraGame,
  type Draft,
  type Edit,
  FilmError,
  type Game,
  gameTitle,
  internal,
  type Player,
  selectedGame,
  teamDraft,
} from "./model";
import { Files } from "./sources";
import { outcome } from "./status";
import { StayUntilUp } from "./stay";
import { sweaters, Uniforms } from "./uniforms";
import { useAlignment } from "./use-alignment";
import { FixtureVenue } from "./venue";
import styles from "./video.css?url";

type Props = {
  guild: string;
  data: HubData;
  staff: boolean;
  gameId?: string;
  sessionId?: string;
  go: (page: Screen, detail?: string) => void;
  visit: (to: Visit) => void;
  onBack: () => void;
  refresh: () => Promise<unknown>;
};
type EditorProps = Pick<Props, "guild" | "data" | "staff"> & {
  options: GoalieOptions;
  game: Game;
  lock: (busy: boolean) => void;
  sent: boolean;
  done: () => void;
};

async function optionsFor(
  guild: string,
  team: string,
  staff: boolean,
  signal: AbortSignal,
  gameId?: string,
  sessionId?: string,
) {
  const options = await get<GoalieOptions>(cameraPath(staff), {
    guild,
    values: {
      team,
      ...(sessionId && { session: sessionId }),
      ...(gameId && { game: gameId }),
    },
    signal,
  });
  if (
    options?.teamId !== team ||
    (!staff && !options.self) ||
    (options.session && options.session.id !== sessionId) ||
    !Array.isArray(options.games) ||
    !Array.isArray(options.clips) ||
    typeof options.upload !== "boolean"
  )
    throw new FilmError("fixture", "Goalie video is unavailable.");
  return options;
}

// A missing or stale selection must never fall back to the latest game.
function cameraTarget(
  { session, games }: GoalieOptions,
  gameId?: string,
  sessionId?: string,
): Game | undefined {
  if (sessionId === undefined) {
    if (gameId && !session)
      return selectedGame(games.filter(cameraGame), gameId);
    return;
  }
  if (
    gameId !== undefined ||
    !session ||
    session.id !== sessionId ||
    !/^[a-f0-9]{32}$/.test(sessionId) ||
    (session.kind !== "stick-puck" && session.kind !== "drop-in")
  )
    return;
  return {
    id: session.id,
    kind: session.kind,
    opponent: KIND_NAMES[session.kind],
    startsAt: session.startsAt,
    endsAt: session.endsAt,
    rink: session.venue,
  };
}

function Upload({
  guild,
  data,
  staff,
  options,
  game,
  lock,
  sent,
  done,
}: EditorProps) {
  const roster = data.practice.roster;
  const suggested = game.players?.filter((p) =>
    staff
      ? roster.some((r) => r.id === p.personId)
      : p.personId === options.self,
  );
  const [draft, set] = useState<Draft>(() => teamDraft(game, options.colors));
  const [target, select] = useState<Player>(() => ({
    personId: staff
      ? ((suggested?.length === 1 ? suggested[0]?.personId : "") ?? "")
      : (options.self ?? ""),
    number: suggested?.length === 1 ? (suggested[0]?.number ?? "") : "",
    role: "goalie",
  }));
  const [progress, report] = useState<number>();
  const [submitError, fail] = useState<Error>();
  const [sending, send] = useState(false);
  const { on } = useSignal();
  const client = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const pending = useRef<AbortController | null>(null);
  const busy = progress !== undefined;
  const file = draft.sources[0]?.file;
  const [measured, measure] = useState<{
    file: File;
    seconds?: number;
    error?: Error;
  }>();
  const current = measured?.file === file ? measured : undefined;
  const seconds = current?.seconds;
  const cost = seconds ? goalieVideoCredits(seconds) : undefined;
  const paid = { guild, team: data.team, staff };
  const account = useAccount(paid, "team");
  const club = useClub(paid);
  const short = !!cost && !!account && account.left < cost;
  const error = submitError ?? current?.error;
  const sync = useAlignment(
    game,
    draft.sources[0],
    seconds,
    options.session?.id,
  );
  const timed = {
    ...draft,
    sources: draft.sources.map((s) => ({
      ...s,
      offset: sync.offset ?? s.offset,
    })),
  };
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    const { signal } = controller;
    void duration(file, signal).then(
      (seconds) => {
        if (!signal.aborted) measure({ file, seconds });
      },
      (error) => {
        if (!signal.aborted) measure({ file, error });
      },
    );
    return () => controller.abort();
  }, [file]);
  useEffect(
    () => () => {
      pending.current?.abort();
      lock(false);
    },
    [lock],
  );
  const edit: Edit = (patch) => {
    if (pending.current) return;
    fail(undefined);
    if (patch.sources) sync.manual(patch.sources[0]?.file);
    if (patch.sources && patch.sources[0]?.file !== file) measure(undefined);
    set((d) => ({ ...d, ...patch }));
  };
  function update(patch: Partial<Player>) {
    if (pending.current) return;
    select({ ...target, ...patch });
    edit({ playersConfirmed: false });
  }
  async function submit() {
    if (
      pending.current ||
      !on ||
      sync.pending ||
      !seconds ||
      draft.sources.length !== 1
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    lock(true);
    report(0);
    fail(undefined);
    try {
      const people = staff ? roster : [{ id: options.self ?? "", name: "Me" }];
      const { expectedSide, colors, numbers } = assignment(
        { ...draft, players: [target] },
        game,
        people,
      );
      const goalie = numbers[0];
      if (!goalie?.goalie) throw new FilmError("player", "Choose a goalie.");
      const length = game.endsAt - game.startsAt;
      if (
        !sync.offset?.trim() ||
        !inSession(Number(sync.offset), seconds, length)
      )
        throw new FilmError("duration", "Choose a clip during this session.");
      const timing = splitOffset(Number(sync.offset));
      const [source] = await inspectSources(
        draft.sources.map((s) => ({ ...s, offset: String(timing.offset) })),
        length,
        0,
        undefined,
        signal,
        async () => seconds,
      );
      signal.throwIfAborted();
      if (source?.angle !== "goalie" || draft.sources.length !== 1)
        throw new FilmError("source", "Choose one MP4 or MOV.");
      const { offset, file } = source;
      if (offset >= length || offset + seconds <= 0)
        throw new FilmError("duration", "Choose a clip during this session.");
      await uploadVideo({
        guild,
        team: data.team,
        csrf: data.csrf,
        level: "own",
        file,
        signal,
        progress: report,
        sending: () => send(true),
        camera: {
          staff,
          input: {
            ...(options.session
              ? { sessionId: options.session.id }
              : { gameId: game.id }),
            expectedSide,
            colors,
            personId: goalie.personId,
            number: goalie.number,
            color: goalie.color,
            ...timing,
            seconds,
          },
        },
      });
      signal.throwIfAborted();
      editAfterUpload();
      done();
    } catch (error) {
      if (!signal.aborted) fail(failure(error, "Couldn’t upload this clip."));
    } finally {
      pending.current = null;
      lock(false);
      report(undefined);
      send(false);
      // Also without an answer: it may have been charged.
      void client.invalidateQueries({
        queryKey: [...workspaceKey(guild), "credits"],
      });
    }
  }
  function editAfterUpload() {
    measure(undefined);
    set((d) => ({ ...d, sources: [], playersConfirmed: false }));
  }
  return (
    <Form
      className="hv-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={busy} className="hv-stack">
        <legend className="sr-only">Goalie clip</legend>
        <div className="hv-pair">
          {staff && (
            <SelectField
              label="Goalie"
              required
              empty="Choose player"
              value={target.personId}
              options={roster.map((p) => ({ value: p.id, label: p.name }))}
              onValueChange={(personId) =>
                update({
                  personId,
                  color: undefined,
                  number:
                    suggested?.find((p) => p.personId === personId)?.number ??
                    "",
                })
              }
            />
          )}
          <Field label={staff ? "Goalie number" : "My goalie number"}>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]{1,2}"
              data-invalid="Use 0 to 99, or 00."
              required
              maxLength={2}
              value={target.number}
              onChange={(e) => update({ number: e.currentTarget.value })}
            />
          </Field>
          {internal(game) && (
            <Field label="Sweater color">
              <Options
                required
                empty="Choose color"
                options={sweaters}
                value={target.color ?? ""}
                onChange={(e) =>
                  update({ color: Number(e.currentTarget.value) || undefined })
                }
              />
            </Field>
          )}
        </div>
        <Files draft={timed} edit={edit} angle="goalie" single />
        {sync.controls}
        <Uniforms
          draft={draft}
          edit={edit}
          team={data.name}
          game={game}
          ours={options.colors}
        />
        <Checkbox
          label={
            staff
              ? "Share with this goalie and team C/As"
              : "Share my clip with team C/As"
          }
          required
          checked={draft.playersConfirmed}
          onCheckedChange={(playersConfirmed) => edit({ playersConfirmed })}
        />
        <CostLine cost={cost} account={account} club={club} />
        {short ? (
          <Button
            variant="primary"
            onClick={() =>
              void navigate({
                to: "/apps/gameday",
                search: {
                  ...search,
                  guild,
                  team: data.team,
                  side: `credits/${data.team}`,
                },
              })
            }
          >
            Credits
          </Button>
        ) : (
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !seconds || sync.pending || !on}
          >
            Upload and analyze
          </Button>
        )}
      </fieldset>
      {busy && (
        <>
          <Progress label="Uploading" value={progress} />
          <StayUntilUp />
          {!sending && (
            <Button variant="quiet" onClick={() => pending.current?.abort()}>
              Cancel
            </Button>
          )}
        </>
      )}
      {error && <Failure error={error} />}
      {sent && !error && !busy && !draft.sources.length && (
        <div role="status">Clip uploaded</div>
      )}
    </Form>
  );
}

export function Camera({
  guild,
  data,
  staff,
  gameId,
  sessionId,
  go,
  visit,
  onBack,
  refresh,
}: Props) {
  const { team } = data;
  const [busy, lock] = useState(false);
  const [sent, submitted] = useState<string>();
  const key = [
    ...workspaceKey(guild),
    staff ? "gameday" : "player",
    "hone",
    team,
    "camera",
    gameId,
    sessionId,
  ];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      optionsFor(guild, team, staff, signal, gameId, sessionId),
    gcTime: 0,
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnReconnect: !busy,
    refetchOnWindowFocus: !busy,
    refetchInterval: ({ state }) =>
      !busy && !state.error && state.data?.clips.some(inProgress)
        ? 8000
        : false,
  });
  const options = query.data;
  const running = useRef<string[]>([]);
  useEffect(() => {
    if (!options) return;
    const current = options.clips.filter(inProgress).map((c) => c.id);
    if (running.current.some((id) => !current.includes(id))) void refresh();
    running.current = current;
  }, [options, refresh]);
  function reload() {
    void query.refetch();
    void refresh();
  }
  const failedPaint = useFailedPaint();
  const shown =
    !query.error && query.isFetchedAfterMount && options
      ? cameraTarget(options, gameId, sessionId)
      : undefined;
  function content() {
    if (query.error)
      return (
        <Failed
          under
          scene="unread"
          what="goalie video"
          error={query.error}
          retry={reload}
        />
      );
    if (!query.isFetchedAfterMount || !options) return <Pending />;
    const session = options.session;
    const game = cameraTarget(options, gameId, sessionId);
    const clips = game
      ? options.clips.filter(
          (c) =>
            c.gameId === fixtureOf({ game: game.id, sessionId: session?.id }),
        )
      : [];
    const held = game
      ? (options.held ?? []).filter((c) => c.gameId === game.id)
      : [];
    const visible =
      options.upload && (!staff || data.practice.roster.length > 0);
    const empty = !game
      ? sessionId
        ? "Session unavailable."
        : "Game unavailable."
      : !options.upload
        ? "Video analysis is unavailable."
        : "No players on this team.";
    return (
      <div className="hv-grid">
        <section className="hv-fixtures">
          <div className="hv-stack">
            {game && (
              <>
                <h2>{gameTitle(game)}</h2>
                <FixtureVenue game={game} surface={session?.surface} />
              </>
            )}
            {game && visible ? (
              <Upload
                key={JSON.stringify([
                  game.id,
                  game.startsAt,
                  game.endsAt,
                  game.side,
                  game.kind,
                  options.self,
                ])}
                guild={guild}
                data={data}
                staff={staff}
                lock={lock}
                game={game}
                options={options}
                sent={sent === game.id}
                done={() => {
                  submitted(game.id);
                  reload();
                }}
              />
            ) : (
              !clips.length &&
              !held.length && (
                <>
                  <Empty>{empty}</Empty>
                  <Button onClick={() => go("goalies")}>Goalie drills</Button>
                </>
              )
            )}
          </div>
        </section>
        <section className="hv-stack hv-history">
          {game && (clips.length > 0 || held.length > 0) && (
            <>
              <h2>Goalie reviews</h2>
              <RowList
                label="Goalie reviews"
                cells={{ action: true, badge: true }}
              >
                {held.map((c) => (
                  <ListRow
                    key={c.id}
                    item={c.id}
                    name={gameTitle(game)}
                    meta={`${when(game.startsAt + Math.max(0, c.offset))}, ${clock(c.seconds)}`}
                    badge={
                      <Badge>
                        {c.state === "waiting"
                          ? "Waiting for a Captain"
                          : "Not confirmed"}
                      </Badge>
                    }
                  />
                ))}
                {clips.map((c) => {
                  const source = game;
                  const player =
                    staff &&
                    data.practice.roster.find((p) => p.id === c.personId);
                  const title = player
                    ? `${player.name}, ${gameTitle(source)}`
                    : gameTitle(source);
                  const time = when(source.startsAt + Math.max(0, c.offset));
                  return (
                    <ListRow
                      key={c.id}
                      item={c.id}
                      name={title}
                      meta={`${time}, ${clock(c.seconds)}`}
                      badge={
                        c.state === "complete" && !c.reviewed && !c.partial
                          ? "No clear read"
                          : outcome(c)
                      }
                      action={
                        c.reviewed && (
                          <Button
                            variant="quiet"
                            disabled={busy}
                            onClick={async () => {
                              await refresh();
                              visit({
                                page: "goalies",
                                detail: "findings",
                                filters: {
                                  game: c.gameId,
                                  subject: staff
                                    ? `player-${c.personId}`
                                    : "personal",
                                },
                              });
                            }}
                          >
                            Open review
                          </Button>
                        )
                      }
                    />
                  );
                })}
              </RowList>
            </>
          )}
          <section className="hv-stack">
            <h2>What to watch for</h2>
            <RowList label="What to watch for" cells={{ last: true }}>
              {(
                [
                  "goalieSet",
                  "postSeal",
                  "hold",
                  "steer",
                  "reset",
                  "goaliePass",
                ] as const
              ).map((key) => {
                const setup = teachingSetup(key);
                return (
                  <ListRow
                    key={key}
                    item={key}
                    name={topics[key].name}
                    meta={goalieQuestions[key]}
                    open={
                      setup ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => go(setup.i, setup.detail)}
                        />
                      ) : undefined
                    }
                  />
                );
              })}
            </RowList>
            <ExternalLink href={appHref("/docs/hone+/goalie")}>
              Hone+ guide
            </ExternalLink>
          </section>
        </section>
      </div>
    );
  }
  return (
    <div className="hone-root">
      <link rel="stylesheet" href={styles} precedence="hone-video" />
      <Place
        id="hone-camera"
        title="Behind the net"
        paint={query.error ? failedPaint : plusPaint}
        way={
          <>
            <PageBack onBack={onBack} disabled={busy} />
            <IconButton
              label="Back"
              variant="quiet"
              disabled={busy}
              onClick={onBack}
            >
              <ChevronLeft size={22} aria-hidden />
            </IconButton>
          </>
        }
        wide
        fact={shown ? when(shown.startsAt) : undefined}
        action={
          !query.error && (
            <IconButton
              label="Refresh"
              variant="quiet"
              disabled={busy || query.isFetching}
              onClick={reload}
            >
              <RotateCw size={18} aria-hidden />
            </IconButton>
          )
        }
      >
        {query.error ? (
          content()
        ) : (
          <div className="hone-video">{content()}</div>
        )}
      </Place>
    </div>
  );
}
