import { Search, Target } from "lucide-react";
import { useContext, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  ListRow,
  Poster,
  RowList,
  toast,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { refusalWords } from "../../../../packages/ui/src/states";
import {
  GAME_FOCUS,
  MANAGE_FILM,
  MY_FOCUS,
  TRAINING_TITLES,
} from "../../../../src/copy";
import { canShareFocus } from "../../../../src/team/coaching/focus-cues";
import type {
  FocusChange,
  LearningJump,
  Opportunity,
} from "../../../../src/team/coaching/learning-types";
import { count } from "../../../../src/team/coaching/reads";
import type { HoneData } from "../../../../src/team/coaching/view";
import { useSignal } from "../../../offline/signal";
import { PageBack } from "../../../shell/back";
import { PaneContext } from "../../../shell/frame";
import { Task, Touches } from "../../../shell/side";
import { stamp } from "../../../team/format";
import { clubDay } from "../club-zone";
import type { Screen } from "../data";
import { Bare } from "../empty/art";
import { plusPaint } from "../film";
import { iceStyle } from "../lesson/ice";
import { broken } from "../replay/answer";
import { replayClock } from "../replay/clock";
import { useOrigin } from "../return";
import { Band } from "../review/band";
import { Finder, type Scope } from "./chooser";
import styles from "./focus.css?url";
import { Counts, Evidence, Practice } from "./follow-up";
import { about, confirmed, type Filters, focusView } from "./model";
import { ChosenPlay, moments, Still } from "./moments";

const scopes: Record<Scope, string> = {
  personal: "Mine",
  team: "Team",
  recap: "Recap",
};

type Props = {
  data: HoneData;
  staff: boolean;
  detail?: string;
  recording?: string;
  busy: boolean;
  save: (body: FocusChange) => Promise<boolean>;
  jump: (e: LearningJump, study?: string) => void;
  go: (page: Screen, detail?: string) => void;
  /** Runs a drill at once. */
  start: (i: number, detail: string) => void;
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
  start,
  choose,
  onBack,
}: Props) {
  const root = useOrigin();
  const wide = !!useContext(PaneContext)?.pane;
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
    } catch (error) {
      toast(refusalWords(error), "error");
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }
  const apply = (body: FocusChange) => (staff ? ask(body) : void commit(body));
  const current = staff ? team : personal;
  // The one that is set and the next ones, without the one on the page.
  const others = [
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
        ...cards.slice(0, 3),
      ].filter((c): c is Opportunity => !!c && c.id !== card?.id),
    ),
  ].slice(0, 3);
  const views: Scope[] = [
    ...(personal ? (["personal"] as const) : []),
    ...(team ? (["team"] as const) : []),
    ...(recap ? (["recap"] as const) : []),
  ];
  const name = staff ? GAME_FOCUS : MY_FOCUS;
  const tonight =
    !!data.next &&
    clubDay(data.next.startsAt) === clubDay(Math.floor(Date.now() / 1000));
  const sets = !!change && change.id !== null;
  const seen =
    staff || scope === "team" || scope === "recap"
      ? `${data.name} see it`
      : "Only you see it";
  const side = selected && card && (
    <div className="hone-frame__side" style={iceStyle}>
      <Practice
        staff={staff}
        selection={selected}
        busy={blocked}
        main={!sets}
        go={go}
        start={start}
      />
      <Counts card={card} />
      <section className="hf-others">
        <header>
          <h2>Other plays</h2>
          <Button
            variant="quiet"
            aria-haspopup="dialog"
            onClick={() => find(true)}
          >
            <Search size={18} aria-hidden /> Find a play
          </Button>
        </header>
        {others.length > 0 && (
          <RowList label="Other plays" cells={{ lead: true, fact: true }}>
            {others.map((c) => {
              const lead = c.samples[0];
              return (
                <ListRow
                  key={c.id}
                  item={c.id}
                  lead={
                    <span className="hf-still">
                      <Still card={c} moment={moments(data, c)[0]} />
                    </span>
                  }
                  name={c.title}
                  meta={c === current ? `${name} now` : about(c).join(", ")}
                  fact={lead?.count && count(lead.count)}
                  open={
                    <button
                      type="button"
                      disabled={blocked}
                      onClick={() => pick(c.id)}
                    />
                  }
                />
              );
            })}
          </RowList>
        )}
      </section>
    </div>
  );
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="hone-frame hone-film-focus"
      style={iceStyle}
    >
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-film-focus" />
      )}
      <PageBack onBack={onBack} disabled={blocked} />
      <Band head={{ id: "hone.focus", title: name }} paint="plus" fact={seen}>
        {selected && card ? (
          <>
            {views.length > 1 && (
              <div className="hone-frame__games">
                <Slab
                  label="Focus"
                  buttons
                  views
                  options={views.map((value) => ({
                    value,
                    label: scopes[value],
                  }))}
                  value={scope && scope !== "example" ? scope : null}
                  disabled={blocked}
                  onChange={(view) =>
                    pick(view === "personal" ? (personal?.id ?? "") : view)
                  }
                />
              </div>
            )}
            <ChosenPlay
              key={`${card.id}:${filters.recording}`}
              card={card}
              list={moments(data, card, filters.recording)}
              jump={(source) => jump(source, card.id)}
              busy={blocked}
            />
            <div className="hf-lead" aria-live="polite" aria-atomic="true">
              <Poster as="h2" lines={broken(card.title)} cap={0.13} />
              <p>{card.lesson.cue}</p>
              {about(card).length > 0 && (
                <span className="hf-meta">{about(card).join(", ")}</span>
              )}
            </div>
            {change && (
              <div className="hf-stand">
                {sets ? (
                  <Button
                    variant="primary"
                    size="big"
                    aria-haspopup={staff ? "dialog" : undefined}
                    disabled={blocked || !online}
                    onClick={() => apply(change)}
                  >
                    <Target aria-hidden />{" "}
                    {tonight
                      ? "Set for tonight"
                      : staff
                        ? "Set game focus"
                        : "Set my focus"}
                  </Button>
                ) : (
                  <Button
                    size="big"
                    aria-haspopup={staff ? "dialog" : undefined}
                    disabled={blocked || !online}
                    onClick={() => apply(change)}
                  >
                    Clear focus
                  </Button>
                )}
                {game && (
                  <span className="hf-meta">
                    {game.title}, {stamp(game.startsAt, Date.now() / 1000)}
                  </span>
                )}
              </div>
            )}
            <Evidence
              key={JSON.stringify([scope, card.id])}
              selection={selected}
              busy={blocked}
              staff={staff}
              jump={(source) => jump(source, card.id)}
              recording={filters.recording}
            />
          </>
        ) : (
          <>
            <Bare of="clips" />
            <Poster
              lines={broken(detail ? "Example not found" : "No examples yet")}
              cap={0.16}
            />
            <Button
              variant="primary"
              size="big"
              className="hone-frame__act"
              disabled={blocked}
              onClick={() =>
                cards[0]
                  ? find(true)
                  : staff
                    ? go("video")
                    : go("onice", "skills")
              }
            >
              {cards[0] ? (
                <>
                  <Search aria-hidden /> Find a play
                </>
              ) : staff ? (
                MANAGE_FILM
              ) : (
                TRAINING_TITLES.onice
              )}
            </Button>
          </>
        )}
      </Band>
      {selected &&
        card &&
        (wide ? (
          <Touches beside of="hone.focus" title={name} paint={plusPaint}>
            {side}
          </Touches>
        ) : (
          <div className="hone-frame__below">{side}</div>
        ))}
      {finding && (
        <Task title="Find a play" onClose={() => find(false)} paint={plusPaint}>
          <Finder
            cards={cards}
            current={scope === "recap" ? undefined : card?.id}
            initial={filters}
            busy={blocked}
            still={(c, game) => moments(data, c, game)[0]}
            onPick={pick}
          />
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
                {data.next.title},{" "}
                {stamp(data.next.startsAt, Date.now() / 1000)}
              </strong>
              <p>
                {pending.id === null
                  ? `Remove this focus for everyone on ${data.name}?`
                  : `Everyone on ${data.name} will see this game focus.`}
              </p>
              <p>{[card.title, ...about(card)].join(", ")}</p>
              <p>{card.lesson.cue}</p>
              {source?.jump?.kind === "replay" && (
                <p className="hf-meta">
                  {source.title}, {stamp(source.startsAt, Date.now() / 1000)},{" "}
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
