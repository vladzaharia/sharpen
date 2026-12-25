import { Search, Target, Undo2, X } from "lucide-react";
import { useRef, useState } from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  ConfirmDialog,
  Empty,
  Foot,
  toast,
} from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { canShareFocus } from "../../../../src/team/coaching/focus-cues";
import type {
  FocusChange,
  LearningJump,
  Opportunity,
} from "../../../../src/team/coaching/learning-types";
import { count } from "../../../../src/team/coaching/reads";
import type { HoneData } from "../../../../src/team/coaching/view";
import { positionName } from "../../../../src/training/platform";
import { previewDrill } from "../../../../src/training/practice";
import { useSignal } from "../../../offline/signal";
import { Task, Touches } from "../../../shell/side";
import { stamp } from "../../../team/format";
import { clubDay } from "../club-zone";
import type { Screen } from "../data";
import { plusPaint } from "../film";
import { PlusMark } from "../mark";
import practice from "../practice/practice.css?url";
import { replayClock } from "../replay/clock";
import { useWide } from "../replay/use-wide";
import { useOrigin } from "../return";
import { Finder, type Scope } from "./chooser";
import styles from "./focus.css?url";
import { Evidence, Practice } from "./follow-up";
import { confirmed, type Filters, focusView, sources } from "./model";
import { ChosenPlay, moments, Still } from "./moments";

type Props = {
  data: HoneData;
  staff: boolean;
  detail?: string;
  recording?: string;
  busy: boolean;
  save: (body: FocusChange) => Promise<boolean>;
  jump: (e: LearningJump, study?: string) => void;
  go: (page: Screen, detail?: string) => void;
  choose: (id: string, recording?: string) => void;
  onBack: () => void;
};

export function FilmFocus(props: Props) {
  const { data, staff } = props;
  if (!data.hone || !data.plus) return null;
  return (
    <Workspace
      key={JSON.stringify([data.team, staff, data.practice.self?.id])}
      {...props}
    />
  );
}

function Workspace({
  data,
  staff,
  detail,
  recording,
  busy,
  save,
  jump,
  go,
  choose,
  onBack,
}: Props) {
  const root = useOrigin();
  const wide = useWide();
  const online = useSignal().on;
  const [finding, find] = useState(false);
  const [selectedFilters, filter] = useState<Filters>({});
  const filters = { ...selectedFilters, recording };
  const [pending, ask] = useState<FocusChange>();
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const { cards, selected, personal, team, recap, change } = focusView(
    data,
    staff,
    detail,
    filters.recording,
  );
  const { card, scope } = selected ?? {};
  const game =
    scope === "recap"
      ? data.last
      : scope === "team" || (staff && card && canShareFocus(data.next, card))
        ? data.next
        : null;
  const blocked = busy || saving;
  const request = pending && confirmed(pending, change);
  const source = request?.id ? card?.samples[0] : selected?.focus?.baseline;
  function pick(id: string, next: Filters = {}) {
    filter(next);
    find(false);
    choose(id, next.recording);
  }
  async function commit(body: FocusChange) {
    if (locked.current || blocked || !online || !card) return;
    locked.current = true;
    setSaving(true);
    try {
      if (await save(body)) {
        ask(undefined);
        choose(card.id);
        toast(
          body.id === null
            ? "Focus cleared."
            : staff
              ? "Game focus shared."
              : "Private focus saved.",
        );
      }
    } catch {
      toast("Couldn’t save focus.", "error");
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }
  const apply = (body: FocusChange) => (staff ? ask(body) : void commit(body));
  const current = staff ? team : personal;
  // The habit that is set, then the next ones, and the chosen one.
  const habits = [
    ...new Set(
      [
        current,
        ...cards
          .filter(
            (c) =>
              c.key &&
              (staff ? canShareFocus(data.next, c) : c.source === "personal"),
          )
          .slice(0, 3),
        scope === "recap" ? undefined : card,
      ].filter((c): c is Opportunity => !!c),
    ),
  ];
  const views: Scope[] = [
    ...(personal ? (["personal"] as const) : []),
    ...(team ? (["team"] as const) : []),
    ...(recap ? (["recap"] as const) : []),
  ];
  const finder = !!cards.length && (
    <Finder
      cards={cards}
      current={scope === "recap" ? undefined : card?.id}
      initial={filters}
      views={views}
      view={scope && scope !== "example" ? scope : null}
      busy={blocked}
      still={(c, game) => moments(data, c, game)[0]}
      onView={(view) => pick(view === "personal" ? (personal?.id ?? "") : view)}
      onPick={pick}
    />
  );
  const name = staff ? "Game focus" : "My focus";
  const tonight =
    !!data.next &&
    clubDay(data.next.startsAt) === clubDay(Math.floor(Date.now() / 1000));
  const drill = card && previewDrill(card.lesson.ice.i, card.lesson.ice);
  const seen =
    staff || scope === "team" || scope === "recap"
      ? `${data.name} see it`
      : "Only you see it";
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="app-content hone-practice hone-film-focus"
    >
      {practice && (
        <link rel="stylesheet" href={practice} precedence="hone-practice" />
      )}
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-film-focus" />
      )}
      <Block
        id="focus"
        paint={plusPaint}
        shut={{ sign: <PlusMark label="Hone+" />, name, fact: seen }}
      >
        {selected && card ? (
          <ChosenPlay
            key={`${card.id}:${filters.recording}`}
            card={card}
            list={moments(data, card, filters.recording)}
          />
        ) : (
          <Empty>{detail ? "Example unavailable." : "No examples yet."}</Empty>
        )}
        <div className="hf-pick">
          {selected && card && (
            <div className="hf-habits" role="radiogroup" aria-label={name}>
              {habits.map((c) => {
                const lead = c.samples[0];
                const own = previewDrill(c.lesson.ice.i, c.lesson.ice);
                return (
                  <label className="hf-habit" key={c.id}>
                    <input
                      type="radio"
                      name="hone-focus"
                      checked={c.id === card.id}
                      disabled={blocked}
                      onChange={() => pick(c.id)}
                    />
                    <span className="hf-still">
                      <Still card={c} moment={moments(data, c)[0]} />
                    </span>
                    <span className="hf-habit__words">
                      <b>{c.title}</b>
                      <small>
                        {c === current
                          ? `${name} now`
                          : own && `${own.title}, ${own.minutes} min`}
                      </small>
                    </span>
                    {lead?.count && <em>{count(lead.count)}</em>}
                  </label>
                );
              })}
            </div>
          )}
          <div className="hf-stand">
            {game && (
              <span className="hf-meta">
                {game.title} · {stamp(game.startsAt, Date.now() / 1000)}
              </span>
            )}
            {change ? (
              <Button
                variant="primary"
                size="big"
                aria-haspopup={staff ? "dialog" : undefined}
                disabled={blocked || !online || change.id === null}
                onClick={() => apply(change)}
              >
                <Target aria-hidden />{" "}
                {tonight && change.id !== null
                  ? "Set for tonight"
                  : staff
                    ? "Set game focus"
                    : "Set my focus"}
              </Button>
            ) : (
              card &&
              drill && (
                <Button
                  variant="primary"
                  size="big"
                  disabled={blocked}
                  onClick={() => go(card.lesson.ice.i, card.lesson.ice.detail)}
                >
                  Start {drill.title}
                </Button>
              )
            )}
            <Foot>
              <Actions>
                {!wide && !!cards.length && (
                  <Action sign={<Search />} onClick={() => find(true)}>
                    Find a play
                  </Action>
                )}
                {change?.id === null && (
                  <Action
                    sign={<X />}
                    disabled={blocked || !online}
                    onClick={() => apply(change)}
                  >
                    Clear focus
                  </Action>
                )}
                <Action sign={<Undo2 />} disabled={blocked} onClick={onBack}>
                  Back
                </Action>
              </Actions>
            </Foot>
          </div>
        </div>
        {selected && card && (
          <div {...paintProps("black")} className="hf-below">
            <div className="hf-study">
              <div className="hf-lead" aria-live="polite" aria-atomic="true">
                <h3>{card.title}</h3>
                <span className="hf-meta">
                  {sources[card.source]} · {positionName(card.role)}
                </span>
                <p>{card.lesson.cue}</p>
              </div>
              <Evidence
                key={JSON.stringify([scope, card.id])}
                selection={selected}
                busy={blocked}
                staff={staff}
                jump={(source) => jump(source, card.id)}
                recording={filters.recording}
              />
            </div>
            <Practice
              staff={staff}
              selection={selected}
              busy={blocked}
              go={go}
            />
          </div>
        )}
      </Block>
      {wide && finder && (
        <Touches beside of="hone.focus" title="Find a play" paint={plusPaint}>
          {finder}
        </Touches>
      )}
      {!wide && finding && finder && (
        <Task title="Find a play" onClose={() => find(false)} paint={plusPaint}>
          {finder}
        </Task>
      )}
      {pending && (
        <ConfirmDialog
          title={
            pending.id === null
              ? "Clear game focus?"
              : team
                ? "Replace game focus?"
                : "Set game focus?"
          }
          tone={pending.id === null ? "danger" : "primary"}
          confirm={pending.id === null ? "Clear focus" : "Share focus"}
          disabled={!request || !online}
          busy={blocked}
          error={
            !request && !saving
              ? new Error("Focus changed. Open it again.")
              : null
          }
          onConfirm={() => {
            if (request) void commit(request);
          }}
          onClose={() => ask(undefined)}
        >
          {request && card && data.next && (
            <>
              <strong>
                {data.next.title} ·{" "}
                {stamp(data.next.startsAt, Date.now() / 1000)}
              </strong>
              <p>
                {pending.id === null
                  ? `Remove this focus for everyone on ${data.name}?`
                  : `Everyone on ${data.name} will see this game focus.`}
              </p>
              <p>
                {card.title} · {positionName(card.role)}
              </p>
              <p>{card.lesson.cue}</p>
              {source?.jump?.kind === "replay" && (
                <p className="hf-meta">
                  {source.title} · {stamp(source.startsAt, Date.now() / 1000)} ·{" "}
                  {replayClock(source.jump.at)}
                </p>
              )}
            </>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
