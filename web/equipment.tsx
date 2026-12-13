import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { ChevronRight, Disc3, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { CYCLES, cyclesLeft } from "../src/copy";
import {
  bookable,
  hollowGuideLines,
  RING_CYCLE_CAPACITY,
} from "../src/hollows";
import { ringStatus } from "../src/ring-status";
import { ringCycles } from "../src/sharpening/work";
import { useChangeMotion } from "./brand";
import { ApiError, type Dashboard, dashboardQuery } from "./client";
import { DashboardContent } from "./dashboard";
import { FilterBar, ListRow, RowList } from "./list";
import { hollows as hollowsPage, requests as requestsPage } from "./navigation";
import { grindPaths, isGrindPath } from "./routes";
import { RowMenu, RowMenuItem } from "./row-menu";
import { WorkControls, WorkStyles } from "./sharpening";
import { plural } from "./team-badges";
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  formData,
  HollowValue,
  Modal,
  Notice,
  PageHeading,
  Panel,
  RingImage,
  type Status,
  StatusBadge,
  Table,
  toast,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

type Ring = Dashboard["hollows"][number];
type RingAction =
  | { kind: "availability" | "usage" }
  | { kind: "replace" | "remaining"; ring: Ring };

function remaining(ring: Ring) {
  return Math.max(
    0,
    (ring.cycle_capacity ?? RING_CYCLE_CAPACITY) - (ring.cycles_used ?? 0),
  );
}

/** Only a ring that needs attention has a status; a healthy ring has none. */
function lifeStatus(ring: Ring, lowPercent: number): Status | undefined {
  return ringStatus(
    remaining(ring),
    ring.cycle_capacity ?? RING_CYCLE_CAPACITY,
    lowPercent,
  );
}

function RingLife({ ring, passes }: { ring: Ring; passes: number }) {
  const left = remaining(ring);
  const capacity = ring.cycle_capacity ?? RING_CYCLE_CAPACITY;
  const change = useChangeMotion<HTMLSpanElement>(left, "count");
  return (
    <span className="stock-life">
      <span ref={change}>
        {left} / {capacity} {CYCLES} left
      </span>
      <meter
        min={0}
        max={capacity}
        value={left}
        aria-label={`${ring.label} ring life`}
      />
      <span>≈ {plural(Math.floor(left / ringCycles(passes)), "pair")}</span>
    </span>
  );
}

/** The booking gate uses the same stock fields as the player and Discord. */
function available(ring?: Ring) {
  if (!ring?.enabled || ring.cycle_capacity == null || ring.cycles_used == null)
    return false;
  return bookable({
    enabled: ring.enabled,
    cycle_capacity: ring.cycle_capacity,
    cycles_used: ring.cycles_used,
  });
}

function UsageFields({
  catalog,
  hollow,
  onHollow,
  defaults,
  busy,
}: {
  catalog: Ring[];
  hollow: string;
  onHollow: (id: string) => void;
  defaults: number;
  busy: boolean;
}) {
  const [passes, setPasses] = useState(String(defaults));
  const [pairs, setPairs] = useState("1");
  return (
    <WorkControls
      identify
      label="Hollow"
      catalog={catalog}
      hollow={hollow}
      onHollow={onHollow}
      pairs={{ value: pairs, onChange: setPairs }}
      value={passes}
      minimum={1}
      busy={busy}
      onPasses={setPasses}
    />
  );
}

const ACTION_TITLES = {
  availability: "Manage availability",
  usage: "Record usage",
  remaining: "Set remaining",
  replace: "Replace ring",
} as const;

export function Hollows() {
  const { guild } = useWorkspace();
  return (
    <DashboardContent>
      {(data) => <HollowInventory key={guild} data={data} />}
    </DashboardContent>
  );
}

function HollowInventory({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf);
  const [action, setAction] = useState<
    RingAction & { equipmentEpoch: number }
  >();
  const [hollow, setHollow] = useState("");
  const client = useQueryClient();
  const stale =
    write.error instanceof ApiError &&
    (write.error.field === "equipmentEpoch" ||
      write.error.field === "generation")
      ? write.error
      : null;
  async function refresh() {
    // Retire the rejected form. Even a failed refresh must not reopen it
    // against the previous pool or generation.
    const page = window.location.href;
    choose();
    await client.resetQueries({
      queryKey: dashboardQuery(guild).queryKey,
      exact: true,
    });
    // The previous trigger left with the old list.
    if (
      window.location.href === page &&
      document.activeElement === document.body
    )
      document.getElementById("main")?.focus({ preventScroll: true });
  }
  const owned = data.hollows.filter((item) => item.enabled);
  function choose(next?: RingAction) {
    write.reset();
    setAction(next && { ...next, equipmentEpoch: data.equipment.epoch });
    setHollow(owned[0]?.id ?? data.hollows[0]?.id ?? "");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    const form = formData(event);
    if (!action) return;
    try {
      if (action.kind === "availability") {
        await write.mutateAsync({
          action: "inventory",
          equipmentEpoch: action.equipmentEpoch,
          ids: form.getAll("hollows"),
        });
        toast("Availability saved.");
      } else if (action.kind === "usage") {
        await write.mutateAsync({
          action: "usage",
          equipmentEpoch: action.equipmentEpoch,
          hollow,
          uses: Number(form.get("uses")),
          cyclesPerBlade: Number(form.get("cyclesPerBlade")),
        });
        toast("Usage recorded.");
      } else if (action.kind === "remaining") {
        await write.mutateAsync({
          action: "ring-remaining",
          hollow: action.ring.id,
          generation: action.ring.generation,
          equipmentEpoch: action.equipmentEpoch,
          remaining: Number(form.get("remaining")),
        });
        toast("Ring life updated.");
      }
      choose();
    } catch {}
  }
  async function replace(ring: Ring, equipmentEpoch: number) {
    try {
      await write.mutateAsync({
        action: "replace-ring",
        hollow: ring.id,
        generation: ring.generation,
        equipmentEpoch,
      });
      toast("New ring installed.");
      choose();
    } catch {}
  }
  return (
    <>
      <WorkStyles />
      <PageHeading title={hollowsPage.label}>
        <Button
          variant={owned.length ? "secondary" : "primary"}
          data-tour="hollows-availability"
          onClick={() => choose({ kind: "availability" })}
        >
          Manage availability
        </Button>
        <Button
          variant="primary"
          data-tour="hollows-record"
          disabled={!owned.length}
          onClick={() => choose({ kind: "usage" })}
        >
          <Plus size={17} aria-hidden /> Record usage
        </Button>
      </PageHeading>
      {!owned.length && (
        <div data-tour="hollows-start">
          <Empty>No active rings.</Empty>
        </div>
      )}
      {owned.length > 0 && (
        <Panel className="ring-inventory">
          <RowList
            label="Rings"
            cells={{ lead: true, badge: true, action: true, last: true }}
          >
            {owned.map((ring, index) => {
              const status = lifeStatus(ring, data.settings.lowRingPercent);
              return (
                <ListRow
                  key={ring.id}
                  tour={index === 0 ? "hollows-ring" : undefined}
                  className="list-row--wrap"
                  lead={<RingImage ring={ring} size={48} />}
                  name={
                    <>
                      {ring.label}
                      <span className="stock-guide">{guideText(ring)}</span>
                    </>
                  }
                  meta={
                    <RingLife
                      ring={ring}
                      passes={data.settings.cyclesPerBlade}
                    />
                  }
                  badge={status && <StatusBadge status={status} />}
                  action={
                    status === "empty" ? (
                      <Button
                        variant="primary"
                        onClick={() => choose({ kind: "replace", ring })}
                      >
                        Replace ring
                      </Button>
                    ) : undefined
                  }
                  menu={
                    <RowMenu label={`${ring.label} actions`}>
                      {status !== "empty" && (
                        <RowMenuItem
                          onClick={() => choose({ kind: "replace", ring })}
                        >
                          Replace ring
                        </RowMenuItem>
                      )}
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
        </Panel>
      )}
      {data.ringHistory.length > 0 && (
        <details className="panel disclosure">
          <summary>
            Ring history
            <ChevronRight size={17} className="disclosure-icon" aria-hidden />
          </summary>
          <div className="disclosure-body">
            <Table
              label="Replaced rings"
              headers={["Hollow", "Pairs", "Used", "Replaced"]}
              numeric={[1, 2]}
              rows={data.ringHistory.map((ring) => ({
                key: `${ring.hollow_id}:${ring.replaced_at}`,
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
          </div>
        </details>
      )}
      {action && stale && (
        <Modal
          title={ACTION_TITLES[action.kind]}
          onClose={refresh}
          footer={
            <Button variant="primary" onClick={refresh}>
              Refresh {hollowsPage.label}
            </Button>
          }
        >
          <Notice tone="error">{stale.message}</Notice>
        </Modal>
      )}
      {!stale && action?.kind === "replace" && (
        <ConfirmDialog
          title={ACTION_TITLES.replace}
          confirm="Replace ring"
          onConfirm={() => void replace(action.ring, action.equipmentEpoch)}
          onClose={() => choose()}
          busy={write.isPending}
          error={write.error}
        >
          <div className="record">
            <HollowValue id={action.ring.id} catalog={data.hollows} />
            <span className="muted">{cyclesLeft(remaining(action.ring))}</span>
          </div>
        </ConfirmDialog>
      )}
      {!stale && action && action.kind !== "replace" && (
        <Modal
          title={ACTION_TITLES[action.kind]}
          onClose={() => choose()}
          busy={write.isPending}
          wide={action.kind === "availability"}
          footer={
            <Button
              type="submit"
              form="ring-form"
              variant="primary"
              disabled={write.isPending}
              data-tour={
                action.kind === "availability" ? "availability-save" : undefined
              }
            >
              {action.kind === "availability"
                ? "Save"
                : ACTION_TITLES[action.kind]}
            </Button>
          }
        >
          <Form
            id="ring-form"
            className={action.kind === "usage" ? "work-form stack" : "stack"}
            onSubmit={(e) => void save(e)}
          >
            {action.kind === "availability" && (
              <>
                <fieldset className="stack">
                  <legend>Common hollows</legend>
                  <RingChoices
                    rings={data.hollows.filter((ring) => ring.common)}
                    catalog={data.hollows}
                  />
                </fieldset>
                <details className="disclosure">
                  <summary>
                    Other radius hollows
                    <ChevronRight
                      size={17}
                      className="disclosure-icon"
                      aria-hidden
                    />
                  </summary>
                  <RingChoices
                    rings={data.hollows.filter(
                      (ring) => !ring.common && ring.kind === "Radius",
                    )}
                    catalog={data.hollows}
                  />
                </details>
                <details className="disclosure">
                  <summary>
                    Other FIRE hollows
                    <ChevronRight
                      size={17}
                      className="disclosure-icon"
                      aria-hidden
                    />
                  </summary>
                  <RingChoices
                    rings={data.hollows.filter(
                      (ring) => !ring.common && ring.kind === "FIRE",
                    )}
                    catalog={data.hollows}
                  />
                </details>
              </>
            )}
            {action.kind === "usage" && (
              <UsageFields
                catalog={[
                  ...owned,
                  ...data.hollows.filter((ring) => !ring.enabled),
                ]}
                hollow={hollow}
                onHollow={setHollow}
                defaults={data.settings.cyclesPerBlade}
                busy={write.isPending}
              />
            )}
            {action.kind === "remaining" && (
              <>
                <div className="record">
                  <HollowValue id={action.ring.id} catalog={data.hollows} />
                  <span className="muted">
                    {cyclesLeft(remaining(action.ring))}
                  </span>
                </div>
                <NumberField
                  name="remaining"
                  label="Remaining"
                  suffix={CYCLES}
                  min={0}
                  max={action.ring.cycle_capacity ?? RING_CYCLE_CAPACITY}
                  value={remaining(action.ring)}
                />
              </>
            )}
            {write.error && <Notice tone="error">{write.error.message}</Notice>}
          </Form>
        </Modal>
      )}
    </>
  );
}

function RingChoices({ rings, catalog }: { rings: Ring[]; catalog: Ring[] }) {
  return (
    <div className="ring-choices">
      {rings.map((ring) => (
        <label className="ring-choice" key={ring.id}>
          <span className="check-row">
            <input
              type="checkbox"
              name="hollows"
              value={ring.id}
              defaultChecked={Boolean(ring.enabled)}
            />
            <HollowValue id={ring.id} catalog={catalog} />
          </span>
          <Guide ring={ring} />
        </label>
      ))}
    </div>
  );
}

/** The one dim-line phrase for a ring's bite and glide. */
function guideText(ring: Ring) {
  return hollowGuideLines(ring.id)[0]?.replaceAll("**", "") ?? "";
}

function Guide({ ring }: { ring: Ring }) {
  return ring.kind === "FIRE" ? (
    <span className="ring-guide">
      Bite {ring.guide.bite} · Glide {ring.guide.glide}
    </span>
  ) : (
    <div className="ring-guide">
      <span>Bite</span>
      <meter min={0} max={16} value={ring.guide.position} aria-label="Glide" />
      <span>Glide</span>
    </div>
  );
}

export function Requests() {
  const { guild } = useWorkspace();
  return (
    <DashboardContent>
      {(data) => <RequestList key={guild} data={data} />}
    </DashboardContent>
  );
}

function RequestList({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const grind = useLocation({ select: (l) => isGrindPath(l.pathname) });
  const resolve = useWrite(guild, data.csrf);
  const [decision, setDecision] = useState<{
    request: Dashboard["requests"][number];
    outcome: "resolved" | "dismissed";
  }>();
  const [picked, setHollow] = useState("");
  const asked = data.hollows.filter((ring) =>
    data.requests.some((request) => request.hollow_id === ring.id),
  );
  const hollow = asked.some((ring) => ring.id === picked) ? picked : "";
  const shown = data.requests.filter(
    (request) => !hollow || request.hollow_id === hollow,
  );
  const selected = decision?.request;
  const ring = data.hollows.find((item) => item.id === selected?.hollow_id);
  const dismiss = decision?.outcome === "dismissed";
  function close() {
    resolve.reset();
    setDecision(undefined);
  }
  async function settle() {
    if (!decision) return;
    const { request, outcome } = decision;
    try {
      await resolve.mutateAsync({
        action: "request-resolve",
        outcome,
        userId: request.user_id,
        hollow: request.hollow_id,
      });
      toast(dismiss ? "Request dismissed." : "Request fulfilled.");
      close();
    } catch {}
  }
  return (
    <>
      <WorkStyles />
      <PageHeading title={requestsPage.label}>
        <Link
          className="button"
          to={grind ? grindPaths.hollows : "/hollows"}
          search={scopedSearch(search, guild)}
        >
          <Disc3 size={18} aria-hidden /> {hollowsPage.label}
        </Link>
      </PageHeading>
      {asked.length > 1 && (
        <FilterBar
          selects={[
            {
              label: "Hollow",
              value: hollow,
              onChange: setHollow,
              empty: "All hollows",
              options: asked.map((ring) => ({
                value: ring.id,
                label: ring.label,
                content: <HollowValue id={ring.id} catalog={data.hollows} />,
              })),
              renderValue: (value) =>
                value ? (
                  <HollowValue id={value} catalog={data.hollows} />
                ) : (
                  <span>All hollows</span>
                ),
            },
          ]}
        />
      )}
      <Panel data-tour="requests-list">
        {shown.length === 0 ? (
          <Empty
            action={
              hollow && (
                <Button onClick={() => setHollow("")}>Show all hollows</Button>
              )
            }
          >
            {hollow ? "No requests for this hollow." : "No requests."}
          </Empty>
        ) : (
          <RowList
            label="Requests"
            cells={{ lead: true, action: true, last: true }}
          >
            {shown.map((request) => {
              const ring = data.hollows.find(
                (item) => item.id === request.hollow_id,
              );
              return (
                <ListRow
                  key={`${request.user_id}:${request.hollow_id}`}
                  className="list-row--wrap"
                  lead={ring && <RingImage ring={ring} size={32} />}
                  name={request.name}
                  meta={[
                    ring?.label ?? request.hollow_id,
                    request.note,
                    available(ring) ? "Available now" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  action={
                    <Button
                      variant="primary"
                      aria-haspopup="dialog"
                      onClick={() =>
                        setDecision({ request, outcome: "resolved" })
                      }
                    >
                      Mark fulfilled
                    </Button>
                  }
                  menu={
                    <RowMenu label={`${request.name} request actions`}>
                      <RowMenuItem
                        onClick={() =>
                          setDecision({ request, outcome: "dismissed" })
                        }
                      >
                        Dismiss
                      </RowMenuItem>
                    </RowMenu>
                  }
                />
              );
            })}
          </RowList>
        )}
      </Panel>
      {selected && (
        <ConfirmDialog
          title={dismiss ? "Dismiss request?" : "Mark fulfilled?"}
          confirm={dismiss ? "Dismiss" : "Mark fulfilled"}
          tone={dismiss ? "danger" : "primary"}
          busy={resolve.isPending}
          error={resolve.error}
          onClose={close}
          onConfirm={() => void settle()}
        >
          <div className="stack">
            <HollowValue id={selected.hollow_id} catalog={data.hollows} />
            <p>
              {dismiss
                ? `Notify ${selected.name} that their request was dismissed.`
                : `Notify ${selected.name} that their request is complete.`}
            </p>
            {!dismiss && !available(ring) && (
              <Notice tone="warning">
                This hollow stays unavailable for booking.
              </Notice>
            )}
          </div>
        </ConfirmDialog>
      )}
    </>
  );
}

function NumberField({
  name,
  label,
  suffix,
  min,
  max,
  value,
}: {
  name: string;
  label: string;
  suffix?: string;
  min: number;
  max: number;
  value: number;
}) {
  return (
    <Field label={label} suffix={suffix || undefined}>
      <input
        name={name}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        defaultValue={value}
        required
      />
    </Field>
  );
}
