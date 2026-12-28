import { useQueryClient } from "@tanstack/react-query";
import { Check, Flag, Send } from "lucide-react";
import { useRef, useState } from "react";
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
import { counter, observationTime, type Subject, type Surface } from "./model";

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

/** A Captain or Alternate sends one player a clip and what to do. */
export function SendClip({
  surface,
  subject,
  player,
  name,
  focus,
}: {
  surface: Surface;
  subject: Subject;
  player: string;
  name: string;
  focus?: Finding;
}) {
  const [shown, show] = useState<{ game: string; clip: ClipMarker }>();
  const [done, setDone] = useState("");
  const self = surface.data.practice.self?.id;
  const pick = focus && clipOf(focus);
  if (!focus || !pick || !surface.tell || player === self) return null;
  const sent =
    done === pick.clip.id ||
    surface.data.sent?.includes(`${player}.${pick.clip.id}`);
  const goalie = counter(focus.key, subject);
  const { action } = goalie ?? topics[focus.key];
  const more = goalie ? undefined : topics[focus.key].more;
  return (
    <>
      <Styles href={css} />
      {sent ? (
        <p className="hone-clip-send__sent" role="status">
          <Check size={18} strokeWidth={3} aria-hidden />
          Sent
        </p>
      ) : (
        <Button className="hone-clip-send__go" onClick={() => show(pick)}>
          Send to {name}
        </Button>
      )}
      {shown && (
        <Sheet
          key={shown.clip.id}
          surface={surface}
          player={player}
          name={name}
          habit={focus.key}
          game={shown.game}
          clip={shown.clip}
          cue={[action, more]
            .filter(Boolean)
            .map((line) => `${line?.replace(/\.$/, "")}.`)
            .join(" ")
            .slice(0, WORDS)}
          onClose={() => show(undefined)}
          onSent={() => {
            setDone(shown.clip.id);
            show(undefined);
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
  game,
  clip,
  cue,
  onClose,
  onSent,
}: {
  surface: Surface;
  player: string;
  name: string;
  habit: string;
  game: string;
  clip: ClipMarker;
  cue: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const key = clipKey(surface.data.practice.self?.id, player, clip.id);
  const [words, write] = useState(() => keptClipWords(key) ?? cue);
  const [failed, fail] = useState<{ words: string; error?: Error }>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  // One request for one message: a second try of it is not a second send.
  const request = useRef(crypto.randomUUID() as string);
  const online = useSignal().on;
  async function send() {
    if (locked.current || !online || !words.trim()) return;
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
    onSent();
  }
  return (
    <Task
      title={`Send to ${name}`}
      paint={plusPaint}
      onClose={onClose}
      busy={busy}
      unsaved={false}
      footer={
        <>
          {failed && <Refusal error={failed.error}>{failed.words}</Refusal>}
          <p className="hone-clip-send__sees">{name} sees it</p>
          <Button
            variant="primary"
            size="big"
            wide
            aria-busy={busy}
            disabled={busy || !online || !words.trim() || surface.busy}
            onClick={() => void send()}
          >
            <Send size={20} aria-hidden />
            Send
          </Button>
        </>
      }
    >
      <div className="hone-clip-send__sheet">
        <Styles href={css} />
        <span className="hone-clip-send__still layer-fill">
          <ClipStill clip={clip} />
        </span>
        <TextArea
          label="Message"
          rows={3}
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

type CuesProps = {
  surface: Surface;
  findings: Finding[];
  /** Only this game's, on the page of one game. */
  game?: string;
  watch: (cue: ClipCue) => void;
};

/** What was sent to this player, above the clips of their own review. */
export function Cues(props: CuesProps) {
  return props.surface.data.cues?.length ? <Sent {...props} /> : null;
}

function Sent({ surface, findings, game, watch }: CuesProps) {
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
        return (
          <li key={cue.clip}>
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
            <p>{cue.words}</p>
            {clip && (
              <button
                type="button"
                className="hone-clip-send__still"
                aria-label={`Watch ${observationTime(clip.at)}`}
                onClick={() => watch(cue)}
              >
                <ClipStill clip={clip} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
