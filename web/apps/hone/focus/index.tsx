import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  IconButton,
  Panel,
  toast,
} from "../../../../packages/ui/src";
import { canShareFocus } from "../../../../src/team/coaching/focus-cues";
import type {
  FocusChange,
  LearningJump,
} from "../../../../src/team/coaching/learning-types";
import type { HoneData } from "../../../../src/team/coaching/view";
import { positionName } from "../../../../src/training/platform";
import { stamp } from "../../../team/format";
import type { Screen } from "../data";
import { Heading } from "../practice/drill";
import practice from "../practice/practice.css?url";
import { replayClock } from "../replay/clock";
import { useOrigin } from "../return";
import { Chooser } from "./chooser";
import styles from "./focus.css?url";
import { Evidence, Practice } from "./follow-up";
import { confirmed, examples, type Filters, focusView, sources } from "./model";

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
  const [browse, open] = useState(false);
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
  const list = examples(cards, filters);
  const index =
    scope === "recap" ? -1 : list.findIndex((c) => c.id === card?.id);
  function pick(id: string, next: Filters = {}) {
    filter(next);
    open(false);
    choose(id, next.recording);
  }
  async function commit(body: FocusChange) {
    if (locked.current || blocked || !card) return;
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
  const controls = (personal || team || recap) && (
    <div className="hf-links">
      {personal && (
        <Button
          disabled={blocked}
          aria-pressed={scope === "personal"}
          onClick={() => pick(personal.id)}
        >
          Private focus
        </Button>
      )}
      {team && (
        <Button
          disabled={blocked}
          aria-pressed={scope === "team"}
          onClick={() => pick("team")}
        >
          Team focus
        </Button>
      )}
      {recap && (
        <Button
          disabled={blocked}
          aria-pressed={scope === "recap"}
          onClick={() => pick("recap")}
        >
          Recap
        </Button>
      )}
    </div>
  );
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
      <div className="hf-bar">
        <Heading
          title={staff ? "Game focus" : "My focus"}
          back={onBack}
          busy={blocked}
        />
        {!!cards.length && (
          <div className="hf-browse">
            <Button
              aria-haspopup="dialog"
              aria-label="Browse examples"
              disabled={blocked}
              onClick={() => open(true)}
            >
              <span>
                Browse<span className="hf-extended"> examples</span>
              </span>
            </Button>
            {index >= 0 && list.length > 1 && (
              <div className="hf-pager">
                <IconButton
                  label="Previous example"
                  variant="quiet"
                  disabled={blocked || index === 0}
                  onClick={() => {
                    const c = list[index - 1];
                    if (c) pick(c.id, filters);
                  }}
                >
                  <ChevronLeft size={20} aria-hidden />
                </IconButton>
                <span aria-live="polite" aria-atomic="true">
                  {index + 1} of {list.length}
                </span>
                <IconButton
                  label="Next example"
                  variant="quiet"
                  disabled={blocked || index === list.length - 1}
                  onClick={() => {
                    const c = list[index + 1];
                    if (c) pick(c.id, filters);
                  }}
                >
                  <ChevronRight size={20} aria-hidden />
                </IconButton>
              </div>
            )}
          </div>
        )}
      </div>
      {(controls || game) && (
        <div className="hf-line">
          {controls}
          {game && (
            <span className="hf-meta">
              {game.title} · {stamp(game.startsAt, Date.now() / 1000)}
            </span>
          )}
        </div>
      )}
      {selected && card ? (
        <div className="hf-grid">
          <Panel className="hf-study">
            <div className="hf-lead">
              <div className="hf-line">
                <div aria-live="polite" aria-atomic="true">
                  <h2>{card.title}</h2>
                  <span className="hf-meta">
                    {sources[card.source]} · {positionName(card.role)}
                  </span>
                </div>
                {change && (
                  <Button
                    variant={change.id === null ? "quiet" : "primary"}
                    aria-haspopup={staff ? "dialog" : undefined}
                    disabled={blocked}
                    onClick={() => (staff ? ask(change) : void commit(change))}
                  >
                    {change.id === null
                      ? "Clear focus"
                      : staff
                        ? "Set game focus"
                        : "Set my focus"}
                  </Button>
                )}
              </div>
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
          </Panel>
          <Practice staff={staff} selection={selected} busy={blocked} go={go} />
        </div>
      ) : (
        <Empty>{detail ? "Example unavailable." : "No examples yet."}</Empty>
      )}
      {browse && !!cards.length && (
        <Chooser
          cards={cards}
          current={scope === "recap" ? undefined : card?.id}
          initial={filters}
          onPick={pick}
          onClose={() => open(false)}
        />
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
          disabled={!request}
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
