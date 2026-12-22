import { CYCLES, CYCLES_LEFT, cycles } from "../../../src/copy";
import {
  bookable,
  hollowGuideLines,
  RING_CYCLE_CAPACITY,
} from "../../../src/hollows";
import { ringPercent, ringStatus } from "../../../src/ring-status";
import { ringCycles } from "../../../src/sharpening/work";
import { useChangeMotion } from "../../brand";
import type { Dashboard } from "../../client";
import { ListRow, RowList } from "../../list";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { plural } from "../../team-badges";
import {
  Button,
  HollowValue,
  Panel,
  Sheet,
  STATUS,
  StatusBadge,
  Table,
  when,
} from "../../ui";
import { Ring as RingFigure } from "./bench/ring";

export type Ring = Dashboard["hollows"][number];
export type RingChange = {
  kind: "details" | "remaining" | "replace";
  ring: Ring;
};
export const capacity = (ring: Ring) =>
  ring.cycle_capacity ?? RING_CYCLE_CAPACITY;
export const remaining = (ring: Ring) =>
  Math.max(0, capacity(ring) - (ring.cycles_used ?? 0));
const lifeStatus = (ring: Ring, lowPercent: number) =>
  ringStatus(remaining(ring), capacity(ring), lowPercent);
const guideText = (ring: Ring) =>
  hollowGuideLines(ring.id)[0]?.replaceAll("**", "") ?? "";

/** The booking gate uses the same stock fields as the player and Discord. */
export function available(ring?: Ring) {
  if (!ring?.enabled || ring.cycle_capacity == null || ring.cycles_used == null)
    return false;
  return bookable({
    enabled: ring.enabled,
    cycle_capacity: ring.cycle_capacity,
    cycles_used: ring.cycles_used,
  });
}

function severity(ring: Ring, lowPercent: number) {
  const state = lifeStatus(ring, lowPercent);
  return state === "empty" ? 0 : state === "low" ? 1 : 2;
}

function RingLife({
  ring,
  passes,
  lowPercent,
  compact,
  first,
}: {
  ring: Ring;
  passes: number;
  lowPercent: number;
  compact: boolean;
  first: boolean;
}) {
  const left = remaining(ring);
  const change = useChangeMotion<HTMLSpanElement>(left, "count");
  return (
    <span
      className="stock-life"
      data-state={lifeStatus(ring, lowPercent)}
      data-tour={first && !compact ? "office-ring-cycles" : undefined}
    >
      <span ref={change}>
        {compact ? cycles(left) : `${left} / ${capacity(ring)} ${CYCLES} left`}
      </span>
      <meter
        min={0}
        max={capacity(ring)}
        value={left}
        aria-label={`${ring.label} ring life`}
      />
      <span>≈ {plural(Math.floor(left / ringCycles(passes)), "pair")}</span>
    </span>
  );
}

export function RingList({
  rings,
  settings,
  grind,
  choose,
}: {
  rings: Ring[];
  settings: Dashboard["settings"];
  grind: boolean;
  choose: (action: RingChange) => void;
}) {
  const low = settings.lowRingPercent;
  const ordered = [...rings].sort(
    (a, b) =>
      severity(a, low) - severity(b, low) ||
      a.guide.position - b.guide.position ||
      Number(a.kind === "FIRE") - Number(b.kind === "FIRE"),
  );
  const rows = (
    <RowList label="Rings" cells={{ lead: true, last: true }}>
      {ordered.map((ring, index) => {
        const status = lifeStatus(ring, low);
        const badge = status && <StatusBadge status={status} />;
        return (
          <ListRow
            key={ring.id}
            tour={index === 0 ? "hollows-ring" : undefined}
            className="list-row--wrap"
            lead={<RingFigure id={ring.id} />}
            open={
              <button
                type="button"
                aria-label={`${ring.label} ring details${status ? `, ${STATUS[status].label}` : ""}`}
                aria-haspopup="dialog"
                onClick={() => choose({ kind: "details", ring })}
              />
            }
            name={
              <span className="stock-name">
                {ring.label}
                {badge}
              </span>
            }
            meta={
              <RingLife
                ring={ring}
                lowPercent={low}
                passes={settings.cyclesPerBlade}
                compact={grind}
                first={index === 0}
              />
            }
            menu={
              <RowMenu label={`${ring.label} actions`}>
                <RowMenuItem onClick={() => choose({ kind: "details", ring })}>
                  Ring details
                </RowMenuItem>
                <RowMenuItem onClick={() => choose({ kind: "replace", ring })}>
                  Replace ring
                </RowMenuItem>
                <RowMenuItem
                  onClick={() => choose({ kind: "remaining", ring })}
                >
                  Set remaining
                </RowMenuItem>
              </RowMenu>
            }
          />
        );
      })}
    </RowList>
  );
  const List = rings.length > 1 ? Panel : "div";
  return (
    <List
      className="ring-inventory"
      data-tour={grind ? "grind-stock" : undefined}
    >
      {rows}
    </List>
  );
}

export function RingDetails({
  ring,
  lowPercent,
  choose,
  close,
}: {
  ring: Ring;
  lowPercent: number;
  choose: (action: RingChange) => void;
  close: () => void;
}) {
  const status = lifeStatus(ring, lowPercent);
  return (
    <Sheet
      title="Ring details"
      onClose={close}
      footer={
        <>
          <Button onClick={() => choose({ kind: "remaining", ring })}>
            Set remaining
          </Button>
          <Button
            variant={status === "empty" ? "primary" : "secondary"}
            onClick={() => choose({ kind: "replace", ring })}
          >
            Replace ring
          </Button>
        </>
      }
    >
      <div className="spread ring-detail">
        <HollowValue id={ring.id} catalog={[ring]} />
        {status && <StatusBadge status={status} />}
      </div>
      <span className="muted">{guideText(ring)}</span>
      <dl className="work-facts">
        <div>
          <dt>Ring life</dt>
          <dd>{ringPercent(remaining(ring), capacity(ring))}% left</dd>
        </div>
        <div>
          <dt>{CYCLES_LEFT}</dt>
          <dd>
            {remaining(ring)} of {capacity(ring)}
          </dd>
        </div>
        <div>
          <dt>Pairs on this ring</dt>
          <dd>{ring.ring_uses}</dd>
        </div>
      </dl>
      <section className="stack">
        <h3>Hollow totals</h3>
        <dl className="work-facts">
          <div>
            <dt>Reserved</dt>
            <dd>{ring.reserved}</dd>
          </div>
          <div>
            <dt>Sharpened</dt>
            <dd>{ring.completed}</dd>
          </div>
        </dl>
      </section>
    </Sheet>
  );
}

export function RingHistory({ data }: { data: Dashboard }) {
  return (
    <Table
      label="Replaced rings"
      headers={["Hollow", "Pairs", "Cycles used", "Replaced"]}
      numeric={[1, 2]}
      rows={data.ringHistory.map((ring, index) => ({
        key: `${ring.hollow_id}:${ring.replaced_at}:${index}`,
        cells: [
          <HollowValue
            key="hollow"
            id={ring.hollow_id}
            catalog={data.hollows}
          />,
          ring.ring_uses,
          `${ring.cycles_used} / ${ring.cycle_capacity}`,
          when(ring.replaced_at / 1000, data.settings.timeZone),
        ],
      }))}
    />
  );
}
