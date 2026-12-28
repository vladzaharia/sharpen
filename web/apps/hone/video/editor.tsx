import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  Clapperboard,
  Clock,
  Film,
  Hash,
  History as HistoryIcon,
  Pencil,
  RotateCw,
  Shirt,
  Upload,
  Video,
} from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Action,
  Actions,
  type BlockProps,
  Button,
  ConfirmDialog,
  Facts,
  Form,
  Segmented,
} from "../../../../packages/ui/src";
import { fileSize } from "../../../../packages/ui/src/upload-list";
import { dayLabel } from "../../../../src/core/game-clock";
import { features } from "../../../../src/credits/catalog";
import type { Side } from "../../../../src/team/coaching/topics";
import { outcome as resultLabel } from "../../../../src/team/coaching/video-status";
import { useSignal } from "../../../offline/signal";
import { plural } from "../../../team/format";
import { scopedSearch } from "../../../workspace";
import { useAccount, useClub } from "../cost-sheet";
import { plusPaint } from "../film";
import { PlusMark } from "../mark";
import { ReviewAnalysis } from "./analysis";
import type { Desk } from "./api";
import {
  Align,
  BarnTask,
  mostMinutes,
  Pick,
  refuse,
  strandsOf,
  useReading,
  whenOf,
} from "./film";
import { DeskStack, Field, Say, Trouble, Under } from "./frame";
import { inProgress, placeOfJob } from "./history";
import { Manual } from "./manual";
import {
  type Draft,
  type Edit,
  gameTitle,
  initial,
  internal,
  liveBarn,
  type Target,
  withSources,
} from "./model";
import { useOrder } from "./order";
import { StayUntilUp } from "./stay";
import { type Strand, Table } from "./table";
import { known, PlayerLinks, Uniforms, worn } from "./uniforms";

type Review = { target: Target; draft: Draft };
type Job = "game" | "film" | "jerseys" | "numbers";
/** One game as it was sent, for the strip of the end. */
type Sent = {
  id: string;
  name: string;
  startsAt?: number;
  seconds: number;
  strands: Strand[];
  facts: ReturnType<typeof factsOf>;
};

/** What goes with an order, and what went. */
const factsOf = ({ sources, recording, side, players }: Draft) => [
  {
    icon: Film,
    text: plural(sources.length + Number(!!recording), "recording"),
  },
  ...(side
    ? [{ icon: Shirt, text: `${side === "home" ? "Home" : "Away"} jerseys` }]
    : []),
  ...(players.length
    ? [{ icon: Hash, text: plural(players.length, "number") }]
    : []),
];

const wrongStart = ({ offset }: Draft["sources"][number]) =>
  !/^-?\d+$/.test(offset.trim()) || Number(offset) < -1800;

/** What a review still needs, in the order a person gives it. */
function lacks({ target, draft }: Review, roster: number): Job[] {
  const { game, recent } = target;
  const { recording, sources, players } = draft;
  const need: Job[] = [];
  if (
    !game &&
    !recent &&
    !(
      draft.home.trim() &&
      draft.away.trim() &&
      draft.date &&
      draft.time &&
      Number(draft.minutes) > 0
    )
  )
    need.push("game");
  if (
    (!recording && !sources.some((s) => s.angle === "rink")) ||
    (recording && !(recording.venue.trim() && recording.surface.trim())) ||
    sources.some(wrongStart)
  )
    need.push("film");
  if (!internal(game) && ((game && !draft.side) || !draft.kitsConfirmed))
    need.push("jerseys");
  if (
    game &&
    roster &&
    players.length &&
    !(
      draft.playersConfirmed &&
      players.every(
        (p) =>
          p.personId &&
          p.role &&
          /^\d{1,2}$/.test(p.number) &&
          (!internal(game) || p.color),
      )
    )
  )
    need.push("numbers");
  return need;
}

const words = {
  game: "Enter the game",
  film: "Add film",
  jerseys: "Set jerseys",
  numbers: "Set numbers",
};
const signs = {
  game: <Pencil aria-hidden />,
  film: <Film aria-hidden />,
  jerseys: <Shirt aria-hidden />,
  numbers: <Hash aria-hidden />,
};

export function Editor({
  desk,
  targets,
  name,
  title,
  fact,
  onTitle,
  lead,
  only = false,
  acts,
}: {
  desk: Desk;
  targets: Target[];
  /** The game or games, in the film's own line. */
  name: string;
  title: ReactNode;
  fact?: string;
  /** A press on that line while the film is open. */
  onTitle: () => void;
  /** Stands before the film: what is being scouted. */
  lead?: BlockProps;
  /** Only `lead` shows; the rest is kept. */
  only?: boolean;
  acts?: ReactNode;
}) {
  const { data, options, busy } = desk;
  const {
    reviews,
    transfer,
    edit,
    check,
    run,
    close,
    cancel,
    analysis,
    error,
    outcomes,
    stage,
    progress,
  } = useOrder(desk, targets);
  const navigate = useNavigate();
  const { on } = useSignal();
  const search = useSearch({ strict: false });
  const team = data.team;
  const payer = analysis?.review.payer ?? "team";
  const paid = { guild: desk.guild, team, staff: true };
  const account = useAccount(paid, payer);
  const club = useClub(paid);
  const [confirm, ask] = useState<typeof reviews>();
  const [wish, show] = useState<string>(
    targets.some((t) => t.game || t.recent) ? "film" : "game",
  );
  const [aligning, align] = useState<File>();
  const [sent, keep] = useState<Sent[]>([]);
  const [barn, setBarn] = useState<number>();
  const [kit, setKit] = useState<{ at: number; side: Side }>();
  const [player, setPlayer] = useState<number>();
  // How far the last upload came, for the page that says it stopped.
  const [reached, reach] = useState<number>();
  if (progress !== undefined && progress !== reached) reach(progress);
  // The files are up and the check runs: what fails now is not the upload.
  if (progress === undefined && reached !== undefined && stage === "check")
    reach(undefined);
  const single = reviews.length === 1 ? reviews[0] : undefined;
  const { waiting, wait, lengths, trouble, say } = useReading((file) => {
    if (!single) return;
    edit(
      withSources(single.draft, [
        ...single.draft.sources,
        { file, angle: "rink", offset: "0" },
      ]),
    );
  });
  // Checking shuts the form, so the button that asked has lost the keyboard
  // before the confirmation opens. It gets it back when that one closes.
  const submit = useRef<HTMLButtonElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current && !analysis && !busy)
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) submit.current?.focus();
      });
    if (!busy) shown.current = !!analysis;
  }, [analysis, busy]);
  const begin = useCallback(() => {
    reach(undefined);
    align(undefined);
    show("send");
    void check();
  }, [check]);
  const under = useContext(Under);
  const first = reviews[0];
  if (!first) return null;

  const upload = transfer.length > 0;
  const roster = data.practice.roster;
  const picks = options.upload && !!single;
  const need = [...new Set(reviews.flatMap((r) => lacks(r, roster.length)))];
  const reading = waiting.length > 0;
  const total = Math.ceil(
    reviews.reduce(
      (sum, r) =>
        sum +
        (r.draft.recording ? whenOf(r.target, r.draft).seconds : 0) +
        r.draft.sources.reduce((all, s) => all + (lengths.get(s.file) ?? 0), 0),
      0,
    ) / 60,
  );
  const films = reviews.reduce(
    (sum, r) => sum + r.draft.sources.length + Number(!!r.draft.recording),
    0,
  );
  const pick = (files: File[], replaced?: File) => {
    if (!single) return;
    const draft = replaced
      ? {
          ...single.draft,
          sources: single.draft.sources.filter((s) => s.file !== replaced),
        }
      : single.draft;
    const wrong = refuse([...waiting, ...files], draft);
    say(wrong);
    if (wrong) return;
    if (replaced) edit({ sources: draft.sources });
    align(undefined);
    wait((all) => [...all, ...files]);
  };
  const send = () => {
    if (need.length) return;
    if (upload) ask(reviews);
    else begin();
  };
  /** The one next step from the block that is open. */
  const next = (from: Job | "send") => {
    const missing = need.filter((job) => job !== from);
    const [job] = missing;
    if (job)
      return (
        <Button
          type="submit"
          variant="primary"
          size="big"
          disabled={busy || reading}
          value={job}
        >
          {signs[job]}
          {words[job]}
        </Button>
      );
    const again = from === "send" && !!error && reached !== undefined;
    return (
      <Button
        ref={submit}
        type="submit"
        variant="primary"
        size="big"
        disabled={busy || reading || !on}
      >
        {again ? (
          <RotateCw aria-hidden />
        ) : upload ? (
          <Upload aria-hidden />
        ) : (
          <Clapperboard aria-hidden />
        )}
        {again
          ? "Try again"
          : upload
            ? "Upload and check video"
            : "Check video"}
      </Button>
    );
  };
  const wrap = (from: Job | "send", children: ReactNode) => (
    <Form
      className="hv-order"
      onSubmit={(event) => {
        // A task's own form is not the order.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        const { submitter } = event.nativeEvent as SubmitEvent;
        const job = (submitter as HTMLButtonElement | null)?.value;
        if (job) {
          align(undefined);
          show(job);
        } else if (from === "film" && aligning) align(undefined);
        else send();
      }}
    >
      <fieldset disabled={busy}>
        <legend className="sr-only">Review settings</legend>
        {children}
      </fieldset>
    </Form>
  );
  const wrong = error && <Trouble error={error} />;
  const at = (n: number) => reviews[n];
  // The confirm boxes ask about what is there, so what is not comes first.
  const plain = reviews.flatMap(({ target: { game }, draft }, i) =>
    internal(game) || (game && !draft.side)
      ? []
      : (["home", "away"] as const)
          .filter((side) => !worn(draft.colors[side]))
          .map((side) => ({ at: i, side })),
  )[0];
  const unknown = first.draft.players.findIndex(
    (p) => !known(p, internal(first.target.game)),
  );

  const source = single?.draft.sources.find((s) => s.file === aligning);
  const film = () => {
    if (single && source)
      return (
        <Align
          target={single.target}
          draft={single.draft}
          first={initial(single.target, options, roster)}
          source={source}
          seconds={lengths.get(source.file) ?? 0}
          edit={(fields) => edit(fields, single)}
          goalie={
            !!single.target.game && single.target.game.kind !== "scrimmage"
          }
          onPick={(files) => pick(files, source.file)}
          onRemove={() => {
            edit({
              sources: single.draft.sources.filter((s) => s !== source),
            });
            align(undefined);
          }}
        >
          <Button type="submit" variant="primary" size="big">
            Set the start
          </Button>
        </Align>
      );
    const when = whenOf(first.target, first.draft);
    const empty = !films && !reading;
    const { recording } = first.draft;
    const unset = reviews.findIndex(
      ({ draft: { recording: r } }) =>
        r && !(r.venue.trim() && r.surface.trim()),
    );
    const early = single?.draft.sources.find(wrongStart);
    const bare =
      !reading &&
      !recording &&
      !first.draft.sources.some((s) => s.angle === "rink");
    const sheet = liveBarn(first.target).surface.trim();
    return (
      <>
        {single ? (
          <Table
            startsAt={when.startsAt}
            seconds={when.seconds}
            running={reading}
            strands={strandsOf({
              draft: single.draft,
              when,
              lengths,
              waiting,
              barn: () => setBarn(0),
              align: (file) => {
                say(undefined);
                align(file);
              },
            })}
          />
        ) : (
          <Table
            strands={reviews.map((r, i) => ({
              ...strandsOf({
                draft: r.draft,
                when: whenOf(r.target, r.draft),
                lengths,
                waiting: [],
              })[0],
              key: r.target.recent?.key ?? String(i),
              name: r.target.recent
                ? `${r.target.recent.homeName} vs ${r.target.recent.awayName}`
                : "LiveBarn",
              start: 0,
              seconds: whenOf(r.target, r.draft).seconds,
              press: {
                label: `LiveBarn, ${r.target.recent?.homeName} vs ${r.target.recent?.awayName}`,
                onClick: () => setBarn(i),
              },
            }))}
          />
        )}
        <Field>
          {trouble && (
            <Trouble
              error={trouble}
              action={
                picks && (
                  <Pick quiet multiple onPick={(files) => pick(files)}>
                    Choose another
                  </Pick>
                )
              }
            />
          )}
          {wrong}
          <Say
            lines={[
              reading ? "Reading" : empty ? "No film yet" : String(total),
            ]}
            of={
              reading || empty
                ? undefined
                : single
                  ? `of ${mostMinutes} min`
                  : "min"
            }
          />
          {reading && (
            <p className="sr-only" role="status">
              Reading {waiting[0]?.name}
            </p>
          )}
          <div className="hv-go">
            {first.target.game?.kind === "practice" && (
              <Segmented
                label="Practice review"
                hideLabel
                value={first.draft.skills ? "skills" : "practice"}
                options={[
                  { value: "practice", label: features.practice.name },
                  { value: "skills", label: features.skills.name },
                ]}
                onValueChange={(level) => edit({ skills: level === "skills" })}
              />
            )}
            <div className="hv-main">
              {unset >= 0 ? (
                <Button
                  variant="primary"
                  size="big"
                  onClick={() => setBarn(unset)}
                >
                  <Video aria-hidden />
                  {reviews[unset]?.draft.recording?.venue.trim()
                    ? "Set the sheet"
                    : "Set the venue"}
                </Button>
              ) : early ? (
                <Button
                  variant="primary"
                  size="big"
                  onClick={() => align(early.file)}
                >
                  <Clock aria-hidden />
                  Set the start
                </Button>
              ) : bare ? (
                <>
                  {options.livebarn && (
                    <Button
                      variant="primary"
                      size="big"
                      onClick={() => {
                        const next = liveBarn(first.target);
                        if (!next.venue.trim() || !next.surface.trim())
                          return setBarn(0);
                        edit({ recording: next, recordingChosen: true }, first);
                      }}
                    >
                      <Video aria-hidden />
                      {sheet ? `LiveBarn, ${sheet}` : "LiveBarn"}
                    </Button>
                  )}
                  {picks && (
                    <Pick
                      multiple
                      main={!options.livebarn}
                      onPick={(files) => pick(files)}
                    >
                      Choose files
                    </Pick>
                  )}
                </>
              ) : (
                next("film")
              )}
            </div>
            <Actions>
              {!bare && picks && (
                <Pick act multiple onPick={(files) => pick(files)}>
                  Add files
                </Pick>
              )}
              {!bare && options.livebarn && single && !recording && (
                <Action sign={<Video />} onClick={() => setBarn(0)}>
                  LiveBarn
                </Action>
              )}
              {acts}
              {under && (
                <Action sign={<HistoryIcon />} onClick={() => show(under.id)}>
                  Analysis history
                </Action>
              )}
            </Actions>
          </div>
        </Field>
      </>
    );
  };

  const checking = stage === "check";
  const failedUp = !!error && reached !== undefined;
  const size = transfer.reduce((sum, { file }) => sum + file.size, 0);
  const percent = progress ?? (failedUp ? reached : undefined);
  const side = first.draft.side;
  const numbers = first.draft.players.length;
  const when = whenOf(first.target, first.draft);
  /** The order takes the drafts with it, so their strips are kept for the end. */
  const order = () => {
    keep(
      reviews.map(({ id, target, draft }) => {
        const when = whenOf(target, draft);
        const { game, recent } = target;
        return {
          id,
          name: game
            ? gameTitle(game)
            : recent
              ? `${recent.homeName} vs ${recent.awayName}`
              : `${draft.home.trim()} vs ${draft.away.trim()}`,
          startsAt: when.startsAt,
          seconds: when.seconds,
          strands: strandsOf({ draft, when, lengths, waiting: [] }),
          facts: factsOf(draft),
        };
      }),
    );
    return run();
  };
  const ends = outcomes.map(({ id, duplicate }) => {
    const job = options.jobs.find((j) => j.id === id);
    const over = !!job && !inProgress(job);
    return {
      ...sent.find((game) => game.id === id),
      id,
      running: !duplicate && !over,
      word: over
        ? resultLabel(job.state, job)
        : duplicate
          ? "Already requested"
          : "Started",
    };
  });
  const [end] = ends;
  const ended = end && (wish === "send" || wish === under?.id);
  const sending = end ? (
    <div className="hv-order">
      <div
        className="hv-done"
        role={ends[1] && "status"}
        data-many={!!ends[1] || undefined}
      >
        {ends.map((game) => (
          <Fragment key={game.id}>
            {ends[1] && (
              <h2 className="hv-versus">
                {game.name}
                {game.startsAt !== undefined && (
                  <time>{dayLabel(game.startsAt, Date.now() / 1000)}</time>
                )}
                <span>{game.word}</span>
              </h2>
            )}
            <Table
              startsAt={ends[1] ? undefined : game.startsAt}
              seconds={game.seconds}
              strands={game.strands}
              running={game.running}
            />
          </Fragment>
        ))}
      </div>
      <Field>
        {!ends[1] && (
          <div role="status">
            <Say lines={[end.word]} />
            {end.facts && <Facts items={end.facts} />}
          </div>
        )}
        <div className="hv-go">
          <Button
            variant="primary"
            size="big"
            disabled={busy}
            onClick={() => {
              show("film");
              onTitle();
            }}
          >
            Another game
          </Button>
        </div>
      </Field>
    </div>
  ) : (
    <>
      {single && films > 0 && (
        <div>
          <Table
            startsAt={when.startsAt}
            seconds={when.seconds}
            running={checking && progress === undefined}
            strands={strandsOf({
              draft: single.draft,
              when,
              lengths,
              waiting: [],
              up: percent === undefined ? undefined : percent / 100,
            })}
          />
        </div>
      )}
      <Field>
        {error && (
          <Trouble
            error={error}
            action={
              !failedUp && (
                <Button onClick={() => show("film")}>Open film</Button>
              )
            }
          />
        )}
        <Say
          lines={[
            percent !== undefined
              ? `${percent}%`
              : checking
                ? "Checking"
                : !films
                  ? "No film yet"
                  : upload
                    ? fileSize(size)
                    : `${total} min`,
          ]}
        />
        {single && films > 0 && <Facts items={factsOf(single.draft)} />}
        {checking ? (
          <div className="hv-go">
            <p className="sr-only" role="status">
              {progress === undefined ? "Checking video" : "Uploading"}
            </p>
            {progress !== undefined && <StayUntilUp />}
            <Button size="big" onClick={cancel}>
              Cancel
            </Button>
          </div>
        ) : (
          wrap("send", <div className="hv-go">{next("send")}</div>)
        )}
      </Field>
    </>
  );

  const blocks: BlockProps[] = [];
  if (lead && !ended) blocks.push(lead);
  if (!only && !ended) {
    if (single && !single.target.game && !single.target.recent)
      blocks.push({
        id: "game",
        paint: plusPaint,
        shut: {
          sign: <Pencil />,
          name: "Game",
          fact: [single.draft.home, single.draft.away]
            .filter((s) => s.trim())
            .join(", "),
        },
        // Open, the names stand in its own fields.
        opened: { sign: <Pencil />, name: "Game" },
        children: wrap(
          "game",
          <>
            <div className="hv-form">
              <Manual
                draft={single.draft}
                edit={(fields) => edit(fields, single)}
                teams={options.teams}
              />
            </div>
            <div className="hv-go">
              {wrong}
              {next("game")}
            </div>
          </>,
        ),
      });
    blocks.push({
      id: "film",
      paint: "black",
      shut: { sign: <Film />, name, fact },
      opened: { sign: <PlusMark />, name: title, fact },
      children: wrap("film", film()),
    });
    if (!internal(first.target.game))
      blocks.push({
        id: "jerseys",
        paint: plusPaint,
        shut: {
          sign: <Shirt />,
          name: "Jerseys",
          fact: single
            ? side && (side === "home" ? "Home" : "Away")
            : plural(reviews.length, "game"),
        },
        children: wrap(
          "jerseys",
          <>
            {reviews.map((r, i) => (
              <Fragment
                key={r.target.recent?.key ?? r.target.game?.id ?? "manual"}
              >
                {r.target.recent && !single && (
                  <h2 className="hv-versus">
                    {r.target.recent.homeName} vs {r.target.recent.awayName}
                    <time>
                      {dayLabel(r.target.recent.startsAt, Date.now() / 1000)}
                    </time>
                  </h2>
                )}
                <Uniforms
                  field
                  many={!single}
                  draft={r.draft}
                  edit={((fields) => edit(fields, at(i))) as Edit}
                  team={data.name}
                  game={r.target.game}
                  ours={options.colors}
                  open={kit?.at === i ? kit.side : undefined}
                  onOpen={(side) => setKit(side && { at: i, side })}
                />
              </Fragment>
            ))}
            <div className="hv-go">
              {wrong}
              {plain ? (
                <Button
                  variant="primary"
                  size="big"
                  onClick={() => setKit(plain)}
                >
                  <Shirt aria-hidden />
                  {plain.side === "home"
                    ? "Set home colors"
                    : "Set away colors"}
                </Button>
              ) : (
                next("jerseys")
              )}
            </div>
          </>,
        ),
      });
    const { game } = first.target;
    if (game && roster.length)
      blocks.push({
        id: "numbers",
        paint: plusPaint,
        shut: {
          sign: <Hash />,
          name: "Numbers",
          fact: numbers ? plural(numbers, "player") : undefined,
        },
        children: wrap(
          "numbers",
          <>
            <div className="hv-form">
              <PlayerLinks
                roster={roster}
                draft={first.draft}
                edit={(fields) => edit(fields, first)}
                game={game}
                open={player}
                onOpen={setPlayer}
                main={
                  <div className="hv-go">
                    {wrong}
                    {unknown >= 0 ? (
                      <Button
                        variant="primary"
                        size="big"
                        onClick={() => setPlayer(unknown)}
                      >
                        <Shirt aria-hidden />
                        Set sweater color
                      </Button>
                    ) : (
                      next("numbers")
                    )}
                  </div>
                }
              />
            </div>
          </>,
        ),
      });
  }
  if (ended)
    blocks.push({
      id: "send",
      paint: "black",
      shut: { sign: <Film />, name, fact },
      opened: { sign: <PlusMark />, name: title, fact },
      children: sending,
    });
  else if (!only)
    blocks.push({
      id: "send",
      paint: "black",
      shut: {
        sign: upload ? <Upload /> : <Clapperboard />,
        name: upload ? "Upload" : "Check video",
        fact: films ? `${total} min` : undefined,
      },
      opened: {
        sign: upload ? <Upload /> : <Clapperboard />,
        name: upload ? "Upload" : "Check video",
        fact: name,
      },
      children: sending,
    });
  // One game asked for before: its finished analysis, if this page can open it.
  const [asked, ...rest] = analysis?.items ?? [];
  const before =
    asked?.request.gameId && !rest.length
      ? options.jobs.find(
          (job) =>
            !job.goalieCamera &&
            job.gameId === asked.request.gameId &&
            job.level === asked.request.level &&
            placeOfJob(job, data),
        )
      : undefined;
  const place = before && placeOfJob(before, data);
  const barnReview = barn === undefined ? undefined : reviews[barn];
  return (
    <>
      <DeskStack
        blocks={blocks}
        open={only && lead ? lead.id : wish}
        onOpen={(id) => {
          if (stage) return;
          align(undefined);
          if (id) return show(id);
          if (ended && wish === "send") return onTitle();
          if (wish === "film" && lead) show(lead.id);
          else if (wish === "film" || wish === lead?.id) onTitle();
          else show("film");
        }}
      />
      {barnReview && (
        <BarnTask
          target={barnReview.target}
          draft={barnReview.draft}
          edit={(fields) => edit(fields, barnReview)}
          busy={busy}
          remove={picks}
          onClose={() => setBarn(undefined)}
        />
      )}
      {upload && confirm === reviews && !busy && (
        <ConfirmDialog
          title="Upload video?"
          confirm="Upload"
          onClose={() => ask(undefined)}
          onConfirm={() => {
            ask(undefined);
            begin();
          }}
        >
          <p>{transfer.map(({ file }) => file.name).join(", ")}</p>
        </ConfirmDialog>
      )}
      {analysis && (
        <ReviewAnalysis
          analysis={analysis}
          busy={busy}
          close={close}
          run={order}
          account={account}
          offline={!on}
          club={club}
          open={
            place &&
            (() => {
              close();
              void navigate({
                to: "/apps/gameday/team/$view",
                params: { view: "hone" },
                search: scopedSearch(search, desk.guild, { team, ...place }),
              });
            })
          }
          credits={() =>
            void navigate({
              to: "/apps/gameday",
              search: { guild: desk.guild, team, side: `credits/${team}` },
            })
          }
        />
      )}
    </>
  );
}
