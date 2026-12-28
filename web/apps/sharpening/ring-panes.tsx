import { Link, useRouter, useSearch } from "@tanstack/react-router";
import { ArrowRight, Check, ChevronRight } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Group,
  ListRow,
  RowList,
  toast,
} from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { Plate } from "../../../packages/ui/src/plate";
import {
  CYCLES,
  counted,
  cycles,
  cyclesLeft,
  NOT_ON_OFFER,
} from "../../../src/copy";
import { clock, gameDay, monthDay } from "../../../src/core/game-clock";
import { workEndsAt } from "../../../src/session-state";
import { ringCycles } from "../../../src/sharpening/work";
import { ApiError, appHref, type Dashboard } from "../../client";
import { Ring as Drawn } from "../../hollows/ring";
import { routePaths } from "../../routes";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useDashboardRefresh } from "./dialog";
import { MOST_PASSES, pairJob } from "./jobs";
import {
  available,
  byCut,
  capacity,
  life,
  type Ring,
  remaining,
} from "./stock";
import {
  BladeFoot,
  Count,
  Cut,
  cutWords,
  LifeBar,
  Pane,
  pairsLeft,
  Refusal,
  RingLife,
  reserved,
  whole,
  wornWords,
} from "./stock-parts";

export type StockTask =
  | { kind: "details" | "remaining" | "replace"; ring: Ring }
  | { kind: "usage" | "history" }
  /** `add` is switched on already: a player asked for it. */
  | { kind: "offer"; add?: string };
/** The values a person looked at when the task was opened. */
type Reviewed = StockTask & { equipmentEpoch: number; catalog: Ring[] };

const MOST_PAIRS = 10_000;

function changed(task: Reviewed, data: Dashboard, ring?: Ring) {
  if (task.equipmentEpoch !== data.equipment.epoch)
    return "The equipment pool changed.";
  if (ring) {
    const now = data.hollows.find((item) => item.id === ring.id);
    if (!now || now.generation !== ring.generation)
      return "This ring was replaced.";
    if (
      (task.kind === "replace" || task.kind === "remaining") &&
      remaining(now) !== remaining(ring)
    )
      return "The cycle count changed.";
  }
  if (
    task.kind === "offer" &&
    task.catalog.some(
      (before) =>
        before.enabled !==
        data.hollows.find((item) => item.id === before.id)?.enabled,
    )
  )
    return "Availability changed.";
  return null;
}

/** What a person can do with the rings, and the pane or question it is done in.
 * `aside`: the ring the address opened beside the page, and the way out of it. */
export function useStock(
  data: Dashboard,
  grind: boolean,
  aside?: { ring: Ring; close: () => void },
) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, false, "always");
  const reviewed = (next: StockTask): Reviewed => ({
    ...next,
    equipmentEpoch: data.equipment.epoch,
    catalog: data.hollows,
  });
  const [task, setTask] = useState(
    () => aside && reviewed({ kind: "details", ring: aside.ring }),
  );
  const open = useRef<Reviewed>(undefined);
  // Nothing is open once this is gone, so a late answer closes nothing.
  useLayoutEffect(() => {
    open.current = task;
    return () => {
      open.current = undefined;
    };
  }, [task]);
  const [hollow, setHollow] = useState("");
  const ring =
    task &&
    ("ring" in task
      ? task.ring
      : task.kind === "usage"
        ? task.catalog.find((item) => item.id === hollow)
        : undefined);
  const refused =
    write.error instanceof ApiError &&
    (write.error.field === "equipmentEpoch" ||
      write.error.field === "generation");
  const stale = refused
    ? (write.error?.message ?? null)
    : task && !write.isPending
      ? changed(task, data, ring)
      : null;
  function choose(next?: StockTask) {
    if (!next && aside) {
      if (!open.current) return;
      // The side waits for a question over it, so the question leaves first.
      if (open.current.kind === "replace") setTask(undefined);
      return aside.close();
    }
    write.reset();
    setTask(next && reviewed(next));
    const owned = data.hollows.filter((item) => item.enabled).sort(byCut);
    setHollow(
      owned.find(available)?.id ?? owned[0]?.id ?? data.hollows[0]?.id ?? "",
    );
  }
  const refresh = useDashboardRefresh(() => choose());
  async function save(body: Record<string, unknown>, said: string) {
    if (!task || stale || write.isPending) return;
    try {
      await write.mutateAsync({
        ...body,
        equipmentEpoch: task.equipmentEpoch,
      });
      toast(said);
      // A late answer must not close a task opened after it.
      if (open.current === task) choose();
    } catch {}
  }
  const props = {
    data,
    grind,
    busy: write.isPending,
    error: write.error,
    stale,
    save,
    choose,
    // Leaving a refused or outdated task reads the rings again.
    close: () => (stale ? void refresh() : choose()),
    refresh: () => void refresh(),
  };
  let pane: ReactNode = null;
  // Beside the address the ring stays under the question, and keeping it goes back to it.
  const under = aside && task?.kind === "replace" ? task.ring : undefined;
  const shown = under ?? (task?.kind === "details" ? task.ring : undefined);
  if (shown)
    pane = (
      <>
        <Details {...props} ring={shown} />
        {under && (
          <Replace
            {...props}
            close={() =>
              stale ? void refresh() : choose({ kind: "details", ring: under })
            }
            ring={under}
          />
        )}
      </>
    );
  else if (task?.kind === "remaining")
    pane = <Remaining {...props} ring={task.ring} />;
  else if (task?.kind === "replace")
    pane = <Replace {...props} ring={task.ring} />;
  else if (task?.kind === "usage")
    pane = (
      <Usage
        {...props}
        catalog={task.catalog}
        hollow={hollow}
        onHollow={setHollow}
      />
    );
  else if (task?.kind === "offer")
    pane = (
      <Offer key={task.add} {...props} catalog={task.catalog} add={task.add} />
    );
  else if (task?.kind === "history")
    pane = <History data={data} onClose={() => choose()} />;
  return {
    choose,
    pane,
    stale,
    beside: Boolean(task && task.kind !== "replace"),
  };
}

type PaneProps = {
  data: Dashboard;
  grind: boolean;
  busy: boolean;
  error: Error | null;
  stale: string | null;
  save: (body: Record<string, unknown>, said: string) => Promise<void>;
  choose: (next?: StockTask) => void;
  close: () => void;
  refresh: () => void;
};

/** One button. What stopped it stands above, and then the button is the way on. */
function Save({
  label,
  busy,
  error,
  stale,
  refresh,
  disabled,
  onSave,
  tour,
}: Pick<PaneProps, "busy" | "error" | "stale" | "refresh"> & {
  label: string;
  disabled?: boolean;
  onSave: () => void;
  tour?: boolean;
}) {
  const said = stale ?? error?.message;
  const off = !stale && (busy || disabled);
  return (
    // The tour points at the foot: the button is off until something changes.
    <div
      className="grind-rings-page__save"
      data-tour={tour ? "availability-save" : undefined}
    >
      {said && <Refusal error={stale ? null : error}>{stale}</Refusal>}
      <Button
        variant="primary"
        size="big"
        wide
        aria-disabled={off || undefined}
        onClick={() => {
          if (!off) (stale ? refresh : onSave)();
        }}
      >
        {stale ? "Refresh" : error ? "Try again" : label}
      </Button>
    </div>
  );
}

function Details({
  data,
  choose,
  ring: opened,
  grind,
  close,
  stale,
  refresh,
}: PaneProps & { ring: Ring }) {
  const ring = data.hollows.find((item) => item.id === opened.id) ?? opened;
  const { left, full, pairs, status } = life(ring, data.settings);
  const replace = (
    <Button
      size="big"
      variant={status === "empty" ? "primary" : "secondary"}
      onClick={() => choose({ kind: "replace", ring })}
    >
      Replace ring
    </Button>
  );
  return (
    <Pane
      title={cutWords(ring.id)}
      onClose={close}
      footer={
        stale ? (
          <Save
            label="Refresh"
            busy={false}
            error={null}
            stale={stale}
            refresh={refresh}
            onSave={refresh}
          />
        ) : (
          <div className="grind-rings-page__two">
            <Button
              size="big"
              onClick={() => choose({ kind: "remaining", ring })}
            >
              Set remaining
            </Button>
            {replace}
          </div>
        )
      }
    >
      <div className="grind-rings-page__one" data-status={status}>
        <RingLife ring={ring} settings={data.settings} figures />
        <p>
          <strong>{left}</strong>
          <span>of {full} cycles left</span>
          <span data-part="pairs">
            {status === "empty"
              ? "Empty"
              : status === "low"
                ? `Low, ${pairsLeft(pairs)}`
                : pairsLeft(pairs)}
          </span>
        </p>
      </div>
      <dl className="grind-rings-page__facts">
        {(
          [
            ["Pairs on this ring", ring.ring_uses],
            ["Pairs all time", ring.completed],
          ] as const
        ).map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value ?? 0}</dd>
          </div>
        ))}
      </dl>
      <Holders data={data} hollow={ring.id} grind={grind} />
      <Group name="The cut">
        <div className="grind-rings-page__thecut">
          <BladeFoot id={ring.id} />
          <Scale ring={ring} />
        </div>
      </Group>
    </Pane>
  );
}

/** Who has a slot waiting on this hollow, soonest first. Each opens that pair at its session. */
function Holders({
  data,
  hollow,
  grind,
}: {
  data: Dashboard;
  hollow: string;
  grind: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const router = useRouter();
  const zone = data.settings.timeZone;
  const now = Date.now() / 1000;
  const holders = data.sessions
    .filter((session) => !session.cancelled && workEndsAt(session) > now)
    .flatMap((session) =>
      session.reservations
        .filter((r) => !r.completed_at && r.hollow_id === hollow)
        .map((r) => ({
          ...r,
          session: session.id,
          at: session.startsAt + r.slot * (session.slotMinutes ?? 5) * 60,
        })),
    )
    .sort((a, b) => a.at - b.at);
  if (!holders.length) return null;
  const cycles = holders.length * ringCycles(data.settings.cyclesPerBlade);
  return (
    <Group name={`Reserved, ${cycles} cycles`}>
      <ul className="grind-rings-page__holders">
        {holders.map((r) => {
          const to = `${routePaths.scan}${router.options.stringifySearch(
            scopedSearch(search, guild, {
              event: r.session,
              open: pairJob(r.user_id),
            }),
          )}`;
          const row = (
            <>
              <Plate
                number={r.player_number}
                name={r.player_name ?? r.name}
                letter={r.letter}
                size={28}
                label={
                  r.player_number
                    ? wornWords(r.player_number, r.letter)
                    : undefined
                }
              />
              <strong>{r.player_name ?? r.name}</strong>
              <span>
                {gameDay(r.at, now, zone)}, {clock(r.at, zone)}
              </span>
            </>
          );
          return (
            <li key={`${r.session}:${r.user_id}`}>
              {grind ? (
                <Link to={to}>{row}</Link>
              ) : (
                <a href={appHref(to)}>{row}</a>
              )}
            </li>
          );
        })}
      </ul>
    </Group>
  );
}

const STEPS = Array.from({ length: 17 }, (_, step) => step);

/** Where a hollow stands between bite and glide. FIRE is told in words by its maker. */
function Scale({ ring }: { ring: Ring }) {
  if (ring.kind === "FIRE")
    return (
      <p>
        <span>Bite {ring.guide.bite}</span>
        <span>Glide {ring.guide.glide}</span>
      </p>
    );
  return (
    <div className="grind-rings-page__scale">
      <div
        role="img"
        aria-label={`Step ${ring.guide.position + 1} of 17 from bite to glide`}
      >
        {STEPS.map((step) => (
          <i key={step} data-on={step === ring.guide.position || undefined} />
        ))}
      </div>
      <span>Bite</span>
      <span>Glide</span>
    </div>
  );
}

function Remaining({ ring, close, data, ...rest }: PaneProps & { ring: Ring }) {
  const { left, full, held } = life(ring, data.settings);
  const [value, setValue] = useState(String(left));
  const valid = whole(value, 0, full);
  const next = valid ? Number(value) : left;
  const pairs = Math.floor(next / ringCycles(data.settings.cyclesPerBlade));
  const label = "Set remaining";
  return (
    <Pane
      title={label}
      busy={rest.busy}
      // A retired form can save nothing, so leaving it loses nothing.
      unsaved={rest.stale ? false : undefined}
      onClose={close}
      footer={
        <Save
          {...rest}
          label={label}
          disabled={!valid || next === left}
          onSave={() =>
            void rest.save(
              {
                action: "ring-remaining",
                hollow: ring.id,
                generation: ring.generation,
                remaining: next,
              },
              "Ring life updated.",
            )
          }
        />
      }
    >
      <div className="grind-rings-page__which">
        <Drawn id={ring.id} figures />
        <p>
          <Cut id={ring.id} />
          <span>{cyclesLeft(left)}</span>
        </p>
      </div>
      <Count
        label="New count"
        value={value}
        onChange={setValue}
        min={0}
        max={full}
        by={10}
        after={`of ${full}`}
        disabled={rest.busy}
      />
      <LifeBar
        tall
        label="New count"
        left={next}
        full={full}
        held={Math.min(next, held)}
      />
      <p className="grind-rings-page__sum">
        <strong>{next ? pairsLeft(pairs) : "Empty"}</strong>
      </p>
    </Pane>
  );
}

function Fold({
  name,
  fact,
  open,
  children,
}: {
  name: string;
  fact?: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="grind-rings-page__fold" open={open}>
      <summary>
        <ChevronRight size={18} aria-hidden />
        <span>{name}</span>
        {fact && <small>{fact}</small>}
      </summary>
      {children}
    </details>
  );
}

function Usage({
  data,
  close,
  catalog,
  hollow,
  onHollow,
  ...rest
}: PaneProps & {
  catalog: Ring[];
  hollow: string;
  onHollow: (id: string) => void;
}) {
  const [uses, setUses] = useState("1");
  const [passes, setPasses] = useState(String(data.settings.cyclesPerBlade));
  const rings = [...catalog].sort(byCut);
  const on = rings.filter((ring) => ring.enabled);
  const off = rings.filter((ring) => !ring.enabled);
  const ring = data.hollows.find((item) => item.id === hollow);
  const valid =
    Boolean(ring) &&
    whole(uses, 1, MOST_PAIRS) &&
    whole(passes, 1, MOST_PASSES);
  const cost = valid ? Number(uses) * ringCycles(Number(passes)) : 0;
  const left = ring ? remaining(ring) : 0;
  const tiles = (list: Ring[]) => (
    <div className="grind-rings-page__wheel">
      {list.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={item.id === hollow}
          disabled={rest.busy}
          onClick={() => {
            feel("tick");
            onHollow(item.id);
          }}
        >
          <Drawn id={item.id} />
          <Cut id={item.id} />
        </button>
      ))}
    </div>
  );
  const label = "Record usage";
  return (
    <Pane
      title={label}
      busy={rest.busy}
      // A retired form can save nothing, so leaving it loses nothing.
      unsaved={rest.stale ? false : undefined}
      onClose={close}
      footer={
        <>
          {ring && (
            <p
              className="grind-rings-page__sum"
              data-over={cost > left || undefined}
            >
              <strong>{cycles(cost)}</strong>
              <strong>
                {cost > left
                  ? `Only ${left} on this ring`
                  : cost === left
                    ? "Empty after"
                    : `${left - cost} left after`}
              </strong>
            </p>
          )}
          <Save
            {...rest}
            label={label}
            disabled={!valid}
            onSave={() =>
              void rest.save(
                {
                  action: "usage",
                  generation: catalog.find((item) => item.id === hollow)
                    ?.generation,
                  hollow,
                  uses: Number(uses),
                  cyclesPerBlade: Number(passes),
                },
                "Usage recorded.",
              )
            }
          />
        </>
      }
    >
      <fieldset className="grind-rings-page__field">
        <legend>Hollow</legend>
        {tiles(on)}
      </fieldset>
      {off.length > 0 && <Fold name={NOT_ON_OFFER}>{tiles(off)}</Fold>}
      <Count
        label="Pairs"
        value={uses}
        onChange={setUses}
        min={1}
        max={MOST_PAIRS}
        disabled={rest.busy}
      />
      <Count
        label="Passes per blade"
        value={passes}
        onChange={setPasses}
        min={1}
        max={MOST_PASSES}
        disabled={rest.busy}
      />
      {ring && (
        <>
          <LifeBar
            tall
            label="Cycles after"
            left={left}
            full={capacity(ring)}
            taken={cost}
          />
        </>
      )}
    </Pane>
  );
}

function Offer({
  data,
  grind,
  close,
  catalog,
  add,
  ...rest
}: PaneProps & { catalog: Ring[]; add?: string }) {
  const before = catalog.filter((ring) => ring.enabled).map((ring) => ring.id);
  const [on, setOn] = useState(() => new Set(add ? [...before, add] : before));
  const same =
    on.size === before.length && before.every((hollow) => on.has(hollow));
  const rings = [...catalog].sort(byCut);
  const cuts = (list: Ring[]) => (
    <div className="grind-rings-page__cuts">
      {list.map((ring) => (
        <button
          key={ring.id}
          type="button"
          aria-pressed={on.has(ring.id)}
          disabled={rest.busy}
          onClick={() => {
            feel("tick");
            const next = new Set(on);
            if (!next.delete(ring.id)) next.add(ring.id);
            setOn(next);
          }}
        >
          <span className="grind-rings-page__blade">
            <Cut id={ring.id} />
            <Check size={20} strokeWidth={3} aria-hidden />
            <BladeFoot id={ring.id} />
          </span>
          <small>
            {ring.reserved
              ? reserved(ring.reserved)
              : ring.enabled && !remaining(ring)
                ? "Empty"
                : null}
          </small>
        </button>
      ))}
    </div>
  );
  const more = (name: string, kind: Ring["kind"]) => {
    const list = rings.filter((ring) => !ring.common && ring.kind === kind);
    const lit = list.filter((ring) => on.has(ring.id)).length;
    const open = list.some((ring) => ring.enabled || ring.id === add);
    return (
      list.length > 0 && (
        <Fold name={name} fact={lit > 0 && `${lit} on`} open={open}>
          {cuts(list)}
        </Fold>
      )
    );
  };
  return (
    <Pane
      title="Hollows on offer"
      fact={`${on.size} on`}
      busy={rest.busy}
      // A retired form can save nothing, so leaving it loses nothing.
      unsaved={rest.stale ? false : undefined}
      onClose={close}
      footer={
        <Save
          {...rest}
          label="Save"
          tour
          disabled={same}
          onSave={() =>
            void rest.save(
              {
                action: "inventory",
                ids: catalog
                  .filter((ring) => on.has(ring.id))
                  .map((ring) => ring.id),
              },
              "Availability saved.",
            )
          }
        />
      }
    >
      <div data-tour={grind ? undefined : "office-common-hollows"}>
        <p className="grind-rings-page__ends">
          <span>More bite</span>
          <span>More glide</span>
        </p>
        {cuts(rings.filter((ring) => ring.common))}
      </div>
      {more("Other radius hollows", "Radius")}
      {more("Other FIRE hollows", "FIRE")}
    </Pane>
  );
}

function Replace({
  ring,
  close,
  busy,
  error,
  stale,
  refresh,
  save,
}: PaneProps & { ring: Ring }) {
  const left = remaining(ring);
  return (
    <ConfirmDialog
      title="Replace this ring?"
      confirm={stale ? "Refresh" : "Replace ring"}
      cancel="Keep ring"
      busy={busy}
      onClose={close}
      onConfirm={() =>
        stale
          ? refresh()
          : void save(
              {
                action: "replace-ring",
                hollow: ring.id,
                generation: ring.generation,
              },
              "New ring installed.",
            )
      }
    >
      <div className="grind-rings-page__swap">
        <p>
          <Drawn id={ring.id} figures left={left / capacity(ring)} />
          <strong>{left}</strong>
          <span>{left ? "thrown away" : "empty"}</span>
        </p>
        <ArrowRight size={28} aria-hidden />
        <p>
          <Drawn id={ring.id} figures />
          <strong>{capacity(ring)}</strong>
          <span>cycles, new</span>
        </p>
      </div>
      {(stale || error) && (
        <Refusal error={stale ? null : error}>{stale}</Refusal>
      )}
    </ConfirmDialog>
  );
}

/** The day of something that happened, in the time of the server. */
export const day = (ms: number, timeZone: string) =>
  monthDay(ms / 1000, Date.now() / 1000, timeZone);

/** Rings that were thrown away, the last one first. */
export function Replaced({ data, count }: { data: Dashboard; count: number }) {
  return (
    <RowList label="Replaced rings" cells={{ lead: true, fact: true }}>
      {data.ringHistory.slice(0, count).map((ring) => (
        <ListRow
          key={`${ring.hollow_id}:${ring.replaced_at}`}
          item={`${ring.hollow_id}:${ring.replaced_at}`}
          lead={<Drawn id={ring.hollow_id} />}
          name={<Cut id={ring.hollow_id} />}
          meta={`${counted(ring.ring_uses, "pair")}, ${ring.cycles_used} of ${ring.cycle_capacity} ${CYCLES}`}
          fact={day(ring.replaced_at, data.settings.timeZone)}
        />
      ))}
    </RowList>
  );
}

const PAGE = 20;
const KEPT = 100;

function History({ data, onClose }: { data: Dashboard; onClose: () => void }) {
  const [count, setCount] = useState(PAGE);
  const all = data.ringHistory.length;
  return (
    <Pane title="Ring history" onClose={onClose}>
      <div className="grind-rings-page__history">
        {all === KEPT && <p>Latest {KEPT} replacements</p>}
        <Replaced data={data} count={count} />
        {all > count && (
          <Button wide onClick={() => setCount(count + PAGE)}>
            {`Show ${Math.min(PAGE, all - count)} more`}
          </Button>
        )}
      </div>
    </Pane>
  );
}
