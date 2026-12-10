import { ChevronRight, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { CYCLES, cyclesLeft } from "../src/copy";
import { ringStatus } from "../src/ring-status";
import type { Dashboard } from "./client";
import { DashboardContent } from "./dashboard";
import { hollows as hollowsPage, requests as requestsPage } from "./navigation";
import { RowMenu, RowMenuItem } from "./row-menu";
import { plural } from "./team-badges";
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  formData,
  HollowSelect,
  HollowValue,
  Modal,
  Notice,
  PageHeading,
  Panel,
  SelectField,
  STATUS,
  type Status,
  StatusBadge,
  Table,
  toast,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import { useWorkspace } from "./workspace";

type Ring = Dashboard["hollows"][number];
type RingAction =
  | { kind: "availability" | "usage" }
  | { kind: "remaining" | "replace"; ring: Ring };

function remaining(ring: Ring) {
  return Math.max(0, (ring.cycle_capacity ?? 320) - (ring.cycles_used ?? 0));
}

/** Only a ring that needs attention has a status; a healthy ring has none. */
function lifeStatus(ring: Ring, lowPercent: number): Status | undefined {
  return ringStatus(remaining(ring), ring.cycle_capacity ?? 320, lowPercent);
}

const ACTION_TITLES = {
  availability: "Manage availability",
  usage: "Record usage",
  remaining: "Set remaining",
  replace: "Replace ring",
} as const;

export function Hollows() {
  return (
    <DashboardContent>
      {(data) => <HollowInventory data={data} />}
    </DashboardContent>
  );
}

function HollowInventory({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf);
  const [action, setAction] = useState<RingAction>();
  const [hollow, setHollow] = useState("");
  const owned = data.hollows.filter((item) => item.enabled);
  function choose(next?: RingAction) {
    write.reset();
    setAction(next);
    setHollow(owned[0]?.id ?? data.hollows[0]?.id ?? "");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    const form = formData(event);
    if (!action) return;
    try {
      if (action.kind === "availability") {
        await write.mutateAsync({
          action: "inventory",
          ids: form.getAll("hollows"),
        });
        toast("Availability saved.");
      } else if (action.kind === "usage") {
        await write.mutateAsync({
          action: "usage",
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
          remaining: Number(form.get("remaining")),
        });
        toast("Ring life updated.");
      }
      choose();
    } catch {}
  }
  async function replace(ring: Ring) {
    try {
      await write.mutateAsync({
        action: "replace-ring",
        hollow: ring.id,
        generation: ring.generation,
      });
      toast("New ring installed.");
      choose();
    } catch {}
  }
  return (
    <>
      <PageHeading title={hollowsPage.label}>
        <Button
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
        <Panel>
          <Empty
            action={
              <Button
                data-tour="hollows-start"
                onClick={() => choose({ kind: "availability" })}
              >
                Manage availability
              </Button>
            }
          >
            No active rings.
          </Empty>
        </Panel>
      )}
      {owned.length > 0 && (
        <Panel>
          <ul className="record-list ring-list" aria-label="Rings">
            {owned.map((ring) => {
              const left = remaining(ring);
              const capacity = ring.cycle_capacity ?? 320;
              const status = lifeStatus(ring, data.settings.lowRingPercent);
              return (
                <li
                  key={ring.id}
                  data-tour="hollows-ring"
                  className={`ring-row${status ? ` ring-row--${status}` : ""}`}
                >
                  <strong className="ring-name">
                    <HollowValue id={ring.id} catalog={data.hollows} />
                    {status && <StatusBadge status={status} />}
                  </strong>
                  <div className="ring-life">
                    <meter
                      min={0}
                      max={capacity}
                      low={(capacity * data.settings.lowRingPercent) / 100}
                      optimum={capacity}
                      value={left}
                      aria-label={`${ring.label} remaining ${CYCLES}`}
                    />
                    <span>
                      <strong>
                        {left} / {capacity} {CYCLES}
                      </strong>{" "}
                      <span className="muted">
                        ≈
                        {plural(
                          Math.floor(left / (data.settings.cyclesPerBlade * 2)),
                          "pair",
                        )}
                      </span>
                    </span>
                  </div>
                  <Guide ring={ring} />
                  <div className="actions ring-actions">
                    {status === "empty" && (
                      <Button
                        variant="primary"
                        onClick={() => choose({ kind: "replace", ring })}
                      >
                        Replace ring
                      </Button>
                    )}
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
                  </div>
                </li>
              );
            })}
          </ul>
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
      {action?.kind === "replace" && (
        <ConfirmDialog
          title={ACTION_TITLES.replace}
          confirm="Replace ring"
          onConfirm={() => void replace(action.ring)}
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
      {action && action.kind !== "replace" && (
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
          <Form id="ring-form" className="stack" onSubmit={(e) => void save(e)}>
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
              <>
                <HollowSelect
                  label="Hollow"
                  catalog={[
                    ...owned,
                    ...data.hollows.filter((ring) => !ring.enabled),
                  ]}
                  value={hollow}
                  onChange={setHollow}
                  required
                />
                <div className="form-grid">
                  <NumberField
                    name="uses"
                    label="Pairs"
                    min={1}
                    max={10000}
                    value={1}
                  />
                  <NumberField
                    name="cyclesPerBlade"
                    label="Passes"
                    suffix="per blade"
                    min={1}
                    max={20}
                    value={data.settings.cyclesPerBlade}
                  />
                </div>
              </>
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
                  max={action.ring.cycle_capacity ?? 320}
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
  return (
    <DashboardContent>{(data) => <RequestList data={data} />}</DashboardContent>
  );
}

function RequestList({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const resolve = useWrite(guild, data.csrf);
  const [picked, setHollow] = useState("");
  const asked = data.hollows.filter((ring) =>
    data.requests.some((request) => request.hollow_id === ring.id),
  );
  const hollow = asked.some((ring) => ring.id === picked) ? picked : "";
  const shown = data.requests.filter(
    (request) => !hollow || request.hollow_id === hollow,
  );
  const settle =
    (request: (typeof data.requests)[number], outcome: string) => () => {
      void resolve
        .mutateAsync({
          action: "request-resolve",
          outcome,
          userId: request.user_id,
          hollow: request.hollow_id,
        })
        .then(() =>
          toast(
            outcome === "resolved" ? "Request resolved." : "Request dismissed.",
          ),
        )
        .catch((error: Error) => toast(error.message, "error"));
    };
  const settling = (request: (typeof data.requests)[number]) =>
    resolve.isPending &&
    (resolve.variables as { userId?: string; hollow?: string })?.userId ===
      request.user_id &&
    (resolve.variables as { hollow?: string })?.hollow === request.hollow_id;
  return (
    <>
      <PageHeading title={requestsPage.label} />
      {asked.length > 1 && (
        <div className="equipment-filters">
          <SelectField
            label="Hollow"
            value={hollow}
            onValueChange={setHollow}
            empty="All hollows"
            options={asked.map((ring) => ({
              value: ring.id,
              label: ring.label,
              content: <HollowValue id={ring.id} catalog={data.hollows} />,
            }))}
            renderValue={(value) =>
              value ? (
                <HollowValue id={value} catalog={data.hollows} />
              ) : (
                <span>All hollows</span>
              )
            }
          />
        </div>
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
          <ul className="record-list request-list" aria-label="Requests">
            {shown.map((request) => (
              <li
                key={`${request.user_id}:${request.hollow_id}`}
                className="request-row"
              >
                <span className="request-hollow">
                  <HollowValue id={request.hollow_id} catalog={data.hollows} />
                </span>
                <span className="request-who">
                  <strong>{request.name}</strong>
                  {request.note && (
                    <span className="muted">{request.note}</span>
                  )}
                  {data.hollows.some(
                    (ring) => ring.id === request.hollow_id && ring.enabled,
                  ) && <span className="muted">Available now</span>}
                </span>
                <div className="actions request-actions">
                  <Button
                    variant="primary"
                    disabled={settling(request)}
                    onClick={settle(request, "resolved")}
                  >
                    Resolve
                  </Button>
                  <RowMenu label={`${request.name} request actions`}>
                    <RowMenuItem
                      disabled={settling(request)}
                      onClick={settle(request, "dismissed")}
                    >
                      Dismiss
                    </RowMenuItem>
                  </RowMenu>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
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
