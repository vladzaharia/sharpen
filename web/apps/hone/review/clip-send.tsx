import { useQueryClient } from "@tanstack/react-query";
import { Check, Flag, Pencil, Send, WifiOff, X } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import {
  Actions,
  Button,
  MenuLink,
  Refusal,
  TextArea,
  toast,
} from "../../../../packages/ui/src";
import { REPORT_LABEL } from "../../../../src/copy";
import { REPORT_ABUSE } from "../../../../src/core/app-head";
import type { Drawing } from "../../../../src/team/coaching/clip-drawing";
import type { ClipCue } from "../../../../src/team/coaching/clip-sends";
import {
  type ClipMarker,
  type Finding,
  isRisk,
  topics,
} from "../../../../src/team/coaching/topics";
import { appHref, workspaceKey } from "../../../client";
import { useSignal } from "../../../offline/signal";
import { BlockButton } from "../../../shell/account/block";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { clipKey, keepClipWords, keptClipWords } from "../clip-keep";
import { momentStills, plusPaint } from "../film";
import { Still } from "../replay/clips-list";
import css from "./clip-send.css?url";
import { sidesOf } from "./frame";
import { counter, observationTime, type Subject, type Surface } from "./model";
import type { Sendable } from "./sendable";

const WORDS = 300;

/** The newest play that went wrong, or else the newest play. */
function clipOf(finding: Finding) {
  const all = finding.games
    .toSorted((a, b) => b.at - a.at)
    .flatMap((game) => game.clips.map((clip) => ({ game: game.id, clip })));
  return all.find(({ clip }) => clip.matched === isRisk(finding.key)) ?? all[0];
}

function ClipStill({ clip }: { clip: ClipMarker }) {
  return (
    <>
      <Still
        film={{ id: clip.id }}
        at={clip.at}
        name={momentStills(clip).decision}
      />
      <small>{observationTime(clip.at)}</small>
    </>
  );
}

type Choice = { game: string; clip: ClipMarker };

/** The film of a clip's game, to draw on: its replay and the second. */
function filmOf(data: Surface["data"], { game, clip }: Choice) {
  const span = clip.replay;
  if (!data.hone || !data.plus || !span) return;
  const films = (data.replays ?? []).filter((r) => r.game === game);
  const film = clip.reel
    ? films.find((r) => r.id === clip.reel)
    : films.length === 1
      ? films[0]
      : undefined;
  if (!film) return;
  const middle = (span.start + span.end) / 2;
  const at = clip.at >= span.start && clip.at <= span.end ? clip.at : middle;
  return { game: film.id, at: tenth(at) };
}
const tenth = (seconds: number) => Math.round(seconds * 10) / 10;

/** A Captain or Alternate sends one player a clip and what to do. */
export function SendClip({
  surface,
  subject,
  player,
  name,
  focus,
  chosen,
}: {
  surface: Surface;
  subject: Subject;
  player: string;
  name: string;
  focus?: Finding;
  /** The clip that stands on the page: it is the first to send. */
  chosen?: string;
}) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string[]>([]);
  const self = surface.data.practice.self?.id;
  const first =
    (chosen &&
      focus?.games
        .map((g) => ({
          game: g.id,
          clip: g.clips.find((c) => c.id === chosen),
        }))
        .find((one): one is Choice => !!one.clip)) ||
    (focus && clipOf(focus));
  if (!focus || !first || !surface.tell || player === self) return null;
  const clips = focus.games
    .toSorted((a, b) => b.at - a.at)
    .flatMap((game) => game.clips.map((clip) => ({ game: game.id, clip })));
  const sent = ({ clip }: Choice) =>
    done.includes(clip.id) ||
    !!surface.data.sent?.includes(`${player}.${clip.id}`);
  const left = clips.filter((one) => !sent(one));
  const goalie = counter(focus.key, subject);
  const { action } = goalie ?? topics[focus.key];
  const more = goalie ? undefined : topics[focus.key].more;
  return (
    <>
      <Styles href={css} />
      {left.length ? (
        <Button
          variant="ink"
          size="big"
          wide
          className="hone-clip-send__go"
          onClick={() => setOpen(true)}
        >
          <Send size={20} aria-hidden />
          Send to {name}
        </Button>
      ) : (
        <p className="hone-clip-send__sent" role="status">
          <Check size={18} strokeWidth={3} aria-hidden />
          Sent
        </p>
      )}
      {open && (
        <Sheet
          surface={surface}
          player={player}
          name={name}
          habit={focus.key}
          clips={clips}
          first={sent(first) ? (left[0] ?? first) : first}
          sent={sent}
          cue={[action, more]
            .filter(Boolean)
            .map((line) => `${line?.replace(/\.$/, "")}.`)
            .join(" ")
            .slice(0, WORDS)}
          onClose={() => setOpen(false)}
          onSent={(clip) => {
            setDone((all) => [...all, clip]);
            setOpen(false);
            toast(`Sent to ${name}`, "success");
          }}
        />
      )}
    </>
  );
}

function Sheet({
  surface,
  player,
  name,
  habit,
  clips,
  first,
  sent,
  cue,
  onClose,
  onSent,
}: {
  surface: Surface;
  player: string;
  name: string;
  habit: Finding["key"];
  clips: Choice[];
  first: Choice;
  sent: (one: Choice) => boolean;
  cue: string;
  onClose: () => void;
  onSent: (clip: string) => void;
}) {
  const [picked, pick] = useState(first.clip.id);
  const chosen = clips.find(({ clip }) => clip.id === picked) ?? first;
  const { game, clip } = chosen;
  const self = surface.data.practice.self?.id;
  const key = clipKey(self, player, clip.id);
  // What was typed stands for whichever clip is chosen.
  const [typed, write] = useState(() => keptClipWords(key));
  const words = typed ?? cue;
  const [failed, fail] = useState<{ words: string; error?: Error }>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  // One request for one message: a second try of it is not a second send.
  const request = useRef(crypto.randomUUID() as string);
  const online = useSignal().on;
  const film = surface.replay && !sent(chosen) && filmOf(surface.data, chosen);
  const { missed, made, judged } = sidesOf(habit);
  async function send() {
    if (locked.current || !online || !words.trim() || sent(chosen)) return;
    locked.current = true;
    setBusy(true);
    fail(undefined);
    const ok = await surface.tell?.(
      { action: "clip-send", player, habit, game, clip: clip.id, words },
      request.current,
      { failed: (words, _, error) => fail({ words, error }) },
    );
    locked.current = false;
    setBusy(false);
    if (!ok) return;
    keepClipWords(key);
    onSent(clip.id);
  }
  return (
    <Task
      title={`Send to ${name}`}
      unshared
      paint={plusPaint}
      onClose={onClose}
      busy={busy}
      unsaved={false}
      footer={
        <>
          {failed && <Refusal error={failed.error}>{failed.words}</Refusal>}
          {!online && (
            <p className="hone-clip-send__sees" role="status">
              <WifiOff size={18} aria-hidden /> No signal
            </p>
          )}
          <Button
            variant="primary"
            size="big"
            wide
            aria-busy={busy}
            disabled={
              busy || !online || !words.trim() || sent(chosen) || surface.busy
            }
            onClick={() => void send()}
          >
            <Send size={20} aria-hidden />
            Send clip
          </Button>
        </>
      }
    >
      <div className="hone-clip-send__sheet">
        <Styles href={css} />
        <span className="hone-clip-send__still layer-fill">
          <ClipStill clip={clip} />
        </span>
        {surface.replay && (
          <button
            type="button"
            className="hone-clip-send__draw"
            disabled={busy || !film}
            onClick={() => {
              if (!film) return;
              surface.replay?.({
                page: "replays",
                ...film,
                draw: { player, clip: clip.id },
              });
            }}
          >
            <Pencil size={20} aria-hidden />
            Draw
          </button>
        )}
        {clips.length > 1 && (
          <fieldset className="hone-clip-send__clips" disabled={busy}>
            <legend className="sr-only">Clip</legend>
            {clips.map((one) => (
              <label key={`${one.game}-${one.clip.id}`}>
                <input
                  type="radio"
                  name="clip"
                  className="sr-only"
                  checked={one.clip.id === picked}
                  onChange={() => {
                    pick(one.clip.id);
                    fail(undefined);
                    request.current = crypto.randomUUID();
                  }}
                />
                <span>
                  <Still
                    film={{ id: one.clip.id }}
                    at={one.clip.at}
                    name={momentStills(one.clip).decision}
                  />
                  <small>{observationTime(one.clip.at)}</small>
                </span>
                <span>
                  {sent(one) ? (
                    <b>Sent</b>
                  ) : (
                    <>
                      {judged &&
                        (one.clip.matched ? (
                          <Check size={16} strokeWidth={3} aria-hidden />
                        ) : (
                          <X size={16} strokeWidth={3} aria-hidden />
                        ))}
                      <b>{one.clip.matched ? made : missed}</b>
                    </>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <TextArea
          label="Note"
          hint={`Only ${name} sees it`}
          rows={2}
          grow
          maxLength={WORDS}
          value={words}
          onChange={(event) => {
            const next = event.currentTarget.value;
            write(next);
            request.current = crypto.randomUUID();
            keepClipWords(key, next === cue ? undefined : next);
          }}
        />
      </div>
    </Task>
  );
}

/** One moment with its drawing, to whoever of those on it the sender chooses.
 * The still is the caller's: only the page with the film can paint on it. */
export function SendDrawing({
  surface,
  players,
  first: asked,
  drawing,
  children,
  over,
  onClose,
  onSent,
}: {
  surface: Pick<Surface, "data" | "tell" | "busy">;
  players: Sendable[];
  /** Chosen as the sheet opens: the player a review asked for. */
  first?: string;
  drawing: Drawing;
  children: ReactNode;
  /** The film fills the screen: the sheet stands over it, never beside it. */
  over?: boolean;
  onClose: () => void;
  onSent: (said: string) => void;
}) {
  const [first] = players;
  const key = clipKey(
    surface.data.practice.self?.id,
    "drawing",
    `${first?.game}.${drawing.at}`,
  );
  const [words, write] = useState(() => keptClipWords(key) ?? "");
  const [chosen, choose] = useState<string[]>(() =>
    players.some((p) => p.player === asked) && asked ? [asked] : [],
  );
  const [done, finish] = useState<string[]>([]);
  const [failed, fail] = useState<{ words: string; error?: Error }>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  // One request for one player's message: a second try of it is not a second send.
  const requests = useRef(new Map<string, string>());
  const online = useSignal().on;
  const went = (p: Sendable) => p.sent || done.includes(p.player);
  const to = players.filter((p) => chosen.includes(p.player) && !went(p));
  const off = busy || !online || !to.length || !!surface.busy;

  async function send() {
    if (locked.current || off) return;
    locked.current = true;
    setBusy(true);
    fail(undefined);
    const sent = [...done];
    let missed = false;
    for (const { player, habit, game, clip } of to) {
      const request = requests.current.get(player) ?? crypto.randomUUID();
      requests.current.set(player, request);
      const ok = await surface.tell?.(
        {
          action: "clip-send",
          player,
          habit,
          game,
          clip,
          words,
          drawing,
        },
        request,
        {
          failed: (said, trouble, error) =>
            fail({
              words: trouble && trouble !== "signal" ? "Couldn’t send" : said,
              error,
            }),
        },
      );
      if (ok) {
        sent.push(player);
        finish([...sent]);
      } else missed = true;
    }
    locked.current = false;
    setBusy(false);
    if (missed) return;
    keepClipWords(key);
    const [only] = players.filter((p) => sent.includes(p.player));
    const said =
      sent.length === 1 && only
        ? `Sent to ${only.name}`
        : `Sent to ${sent.length} players`;
    if (!over) toast(said, "success");
    onSent(said);
  }

  return (
    <Task
      title="Draw and send"
      paint={plusPaint}
      unshared
      onClose={onClose}
      busy={busy}
      unsaved={false}
      className={over ? "hone-clip-send--over" : undefined}
      footer={
        <>
          {!online ? (
            <p className="hone-clip-send__sees" role="status">
              <WifiOff size={18} aria-hidden /> No signal
            </p>
          ) : (
            failed && <Refusal error={failed.error}>{failed.words}</Refusal>
          )}
          <Button
            variant="primary"
            size="big"
            wide
            aria-busy={busy}
            disabled={off}
            onClick={() => void send()}
          >
            <Send size={20} aria-hidden />
            Send clip
          </Button>
        </>
      }
    >
      <div className="hone-clip-send__sheet">
        <Styles href={css} />
        <span className="hone-clip-send__still layer-fill">
          {children}
          <small>{observationTime(drawing.at)}</small>
        </span>
        <fieldset className="hone-clip-send__players" disabled={busy}>
          <legend>In this clip</legend>
          {players.map((p) => (
            <label key={p.player}>
              <input
                type="checkbox"
                disabled={went(p)}
                checked={went(p) || chosen.includes(p.player)}
                onChange={(event) => {
                  const on = event.currentTarget.checked;
                  fail(undefined);
                  choose((all) =>
                    on
                      ? [...all, p.player]
                      : all.filter((one) => one !== p.player),
                  );
                }}
              />
              {p.number && <b aria-hidden="true">{p.number}</b>}
              <span>{p.name}</span>
              {went(p) && <span className="sr-only">, sent</span>}
              <Check size={18} strokeWidth={3} aria-hidden />
            </label>
          ))}
        </fieldset>
        <TextArea
          label="Note"
          hint="Only the people you pick see it"
          rows={2}
          grow
          disabled={busy}
          maxLength={WORDS}
          value={words}
          onChange={(event) => {
            const next = event.currentTarget.value;
            write(next);
            requests.current.clear();
            keepClipWords(key, next || undefined);
          }}
        />
      </div>
    </Task>
  );
}

type CuesProps = {
  surface: Pick<Surface, "data" | "guild">;
  findings: Finding[];
  /** Only this game's, on the page of one game. */
  game?: string;
  watch: (cue: ClipCue) => void;
  /** The still with the drawing on it, where the game's record is loaded. */
  drawn?: (cue: ClipCue, clip: ClipMarker) => ReactNode;
};

/** What was sent to this player, above the clips of their own review. */
export function Cues(props: CuesProps) {
  return props.surface.data.cues?.length ? <Sent {...props} /> : null;
}

function Sent({ surface, findings, game, watch, drawn }: CuesProps) {
  const [blocked, block] = useState<string[]>([]);
  const client = useQueryClient();
  const { guild = "", data } = surface;
  const { team } = data;
  const cues = (data.cues ?? []).filter(
    (cue) => !blocked.includes(cue.person) && (!game || cue.game === game),
  );
  if (!cues.length) return null;
  const reread = () =>
    client.invalidateQueries({ queryKey: workspaceKey(guild) });
  return (
    <ul className="hone-cues" aria-label="Sent to you">
      <Styles href={css} />
      {cues.map((cue) => {
        const clip = findings
          .find((f) => f.key === cue.habit)
          ?.games.find((g) => g.id === cue.game)
          ?.clips.find((c) => c.id === cue.clip);
        // A film read again may no longer hold the moment in this clip.
        const gone =
          !!cue.drawing &&
          !!clip?.replay &&
          (cue.drawing.at < clip.replay.start ||
            cue.drawing.at > clip.replay.end);
        const painted = cue.drawing && clip && !gone && drawn?.(cue, clip);
        return (
          <li key={cue.clip}>
            {clip && (
              <button
                type="button"
                className="hone-clip-send__still"
                aria-label={`Watch ${observationTime(clip.at)}`}
                onClick={() => watch(cue)}
              >
                {painted ? (
                  <>
                    {painted}
                    <small>{observationTime(cue.drawing?.at ?? clip.at)}</small>
                  </>
                ) : (
                  <ClipStill clip={clip} />
                )}
              </button>
            )}
            <div>
              <header>
                <h2>From {cue.from}</h2>
                <Actions>
                  <BlockButton
                    more
                    guild={guild}
                    name={cue.from}
                    target={{ source: "player", person: cue.person, team }}
                    also={
                      <MenuLink href={appHref(REPORT_ABUSE)}>
                        <Flag aria-hidden />
                        {REPORT_LABEL}
                      </MenuLink>
                    }
                    onBlocked={() => {
                      block((all) => [...all, cue.person]);
                      void reread();
                    }}
                    onUndone={() => {
                      block((all) => all.filter((p) => p !== cue.person));
                      void reread();
                    }}
                  />
                </Actions>
              </header>
              {cue.words && <p>{cue.words}</p>}
              {gone ? (
                <p className="hone-cues__drawing">
                  Drawing no longer available
                </p>
              ) : (
                cue.drawing &&
                !painted && <p className="hone-cues__drawing">With a drawing</p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
