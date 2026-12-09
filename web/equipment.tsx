import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { type Dashboard, serversQuery } from "./client";
import { DashboardContent } from "./dashboard";
import {
  Badge,
  Button,
  Empty,
  Field,
  formData,
  HollowSelect,
  HollowValue,
  Modal,
  Notice,
  Options,
  PageHeading,
  Panel,
  Table,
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
  const [notice, setNotice] = useState("");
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
        setNotice("Availability saved.");
      } else if (action.kind === "usage") {
        await write.mutateAsync({
          action: "usage",
          hollow,
          uses: Number(form.get("uses")),
          cyclesPerBlade: Number(form.get("cyclesPerBlade")),
        });
        setNotice("Usage recorded.");
      } else if ("ring" in action) {
        await write.mutateAsync({
          action:
            action.kind === "remaining" ? "ring-remaining" : "replace-ring",
          hollow: action.ring.id,
          generation: action.ring.generation,
          remaining:
            action.kind === "remaining"
              ? Number(form.get("remaining"))
              : undefined,
        });
        setNotice(
          action.kind === "remaining"
            ? "Ring life updated."
            : "New ring installed.",
        );
      }
      choose();
    } catch {}
  }
  return (
    <>
      <PageHeading title="Hollows">
        <Button onClick={() => choose({ kind: "availability" })}>
          Manage availability
        </Button>
        <Button variant="primary" onClick={() => choose({ kind: "usage" })}>
          <Plus size={17} aria-hidden /> Record usage
        </Button>
      </PageHeading>
      {notice && <Notice tone="success">{notice}</Notice>}
      {!owned.length && <Empty>No active rings.</Empty>}
      <div className="ring-grid">
        {owned.map((ring) => {
          const left = remaining(ring);
          const capacity = ring.cycle_capacity ?? 320;
          const low = (left / capacity) * 100 <= data.settings.lowRingPercent;
          return (
            <Panel key={ring.id} className="ring-card">
              <div className="spread">
                <h2>
                  <HollowValue id={ring.id} catalog={data.hollows} />
                </h2>
                <Badge tone={low ? "warning" : "success"}>
                  {!left ? "Empty" : low ? "Low" : "Available"}
                </Badge>
              </div>
              <strong>
                {left} / {capacity} cycles
              </strong>
              <meter
                min={0}
                max={capacity}
                low={(capacity * data.settings.lowRingPercent) / 100}
                optimum={capacity}
                value={left}
                aria-label={`${ring.label} remaining cycles`}
              />
              <span className="muted">
                ≈{Math.floor(left / (data.settings.cyclesPerBlade * 2))} pairs
              </span>
              <details>
                <summary>Ring guide</summary>
                <Guide ring={ring} />
              </details>
              <div className="actions">
                <Button onClick={() => choose({ kind: "remaining", ring })}>
                  Set remaining
                </Button>
                <Button
                  variant="quiet"
                  onClick={() => choose({ kind: "replace", ring })}
                >
                  Replace ring
                </Button>
              </div>
            </Panel>
          );
        })}
      </div>
      <details className="panel">
        <summary>Ring history</summary>
        <div className="disclosure-body">
          <Table
            label="Replaced rings"
            headers={["Hollow", "Pairs", "Cycles used", "Replaced"]}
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
      {action && (
        <Modal
          title={
            action.kind === "availability"
              ? "Manage availability"
              : action.kind === "usage"
                ? "Record sharpenings"
                : action.kind === "remaining"
                  ? "Set remaining cycles"
                  : "Replace ring"
          }
          onClose={choose}
          busy={write.isPending}
          wide={action.kind === "availability"}
        >
          <form className="stack" onSubmit={(e) => void save(e)}>
            {action.kind === "availability" && (
              <>
                <fieldset className="stack">
                  <legend>Common hollows</legend>
                  <RingChoices
                    rings={data.hollows.filter((ring) => ring.common)}
                    catalog={data.hollows}
                  />
                </fieldset>
                <details>
                  <summary>Other radius hollows</summary>
                  <RingChoices
                    rings={data.hollows.filter(
                      (ring) => !ring.common && ring.kind === "Radius",
                    )}
                    catalog={data.hollows}
                  />
                </details>
                <details>
                  <summary>Other FIRE hollows</summary>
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
                    label="Pairs sharpened"
                    min={1}
                    max={10000}
                    value={1}
                  />
                  <NumberField
                    name="cyclesPerBlade"
                    label="Passes per blade"
                    min={1}
                    max={20}
                    value={data.settings.cyclesPerBlade}
                  />
                </div>
              </>
            )}
            {"ring" in action && (
              <div className="record">
                <HollowValue id={action.ring.id} catalog={data.hollows} />
                <Badge>{remaining(action.ring)} cycles left</Badge>
              </div>
            )}
            {action.kind === "remaining" && (
              <NumberField
                name="remaining"
                label="Remaining cycles"
                min={0}
                max={action.ring.cycle_capacity ?? 320}
                value={remaining(action.ring)}
              />
            )}
            {action.kind === "replace" && (
              <Notice>Current usage moves to ring history.</Notice>
            )}
            {write.error && <Notice tone="error">{write.error.message}</Notice>}
            <Button
              type="submit"
              variant={action.kind === "replace" ? "danger" : "primary"}
              disabled={write.isPending}
            >
              {action.kind === "availability"
                ? "Save availability"
                : action.kind === "usage"
                  ? "Record sharpenings"
                  : action.kind === "replace"
                    ? "Replace ring"
                    : "Save remaining cycles"}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}

function RingChoices({ rings, catalog }: { rings: Ring[]; catalog: Ring[] }) {
  return (
    <div className="ring-choices">
      {rings.map((ring) => (
        <div className="ring-choice" key={ring.id}>
          <label className="check-row">
            <input
              type="checkbox"
              name="hollows"
              value={ring.id}
              defaultChecked={Boolean(ring.enabled)}
            />
            <HollowValue id={ring.id} catalog={catalog} />
          </label>
          <Guide ring={ring} />
        </div>
      ))}
    </div>
  );
}

function Guide({ ring }: { ring: Ring }) {
  return (
    <div className="stack ring-guide">
      <span className="muted">{ring.guide.summary}</span>
      {ring.kind === "FIRE" ? (
        <span>
          Bite {ring.guide.bite} · Glide {ring.guide.glide}
        </span>
      ) : (
        <div className="spread">
          <span>Bite</span>
          <meter
            min={0}
            max={16}
            value={ring.guide.position}
            aria-label="Glide"
          />
          <span>Glide</span>
        </div>
      )}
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
  const write = useWrite(guild, data.csrf);
  const resolve = useWrite(guild, data.csrf);
  const [panel, setPanel] = useState(false);
  const settle =
    (request: (typeof data.requests)[number], outcome: string) => () => {
      void resolve
        .mutateAsync({
          action: "request-resolve",
          outcome,
          userId: request.user_id,
          hollow: request.hollow_id,
        })
        .catch(() => {});
    };
  const settling = (request: (typeof data.requests)[number]) =>
    resolve.isPending &&
    (resolve.variables as { userId?: string; hollow?: string })?.userId ===
      request.user_id &&
    (resolve.variables as { hollow?: string })?.hollow === request.hollow_id;
  return (
    <>
      <PageHeading title="Hollow requests">
        <Button
          variant="primary"
          onClick={() => {
            write.reset();
            setPanel(true);
          }}
        >
          Post service panel
        </Button>
      </PageHeading>
      {data.panels.map((post) => (
        <Notice key={post.id} tone={post.last_error ? "error" : "success"}>
          #
          {data.channels.find((c) => c.id === post.channel_id)?.name ??
            post.channel_id}{" "}
          ·{" "}
          {post.last_error ||
            (!post.message_id
              ? "Queued"
              : post.pin === -1
                ? "Posted. Pin failed."
                : post.pin === 2
                  ? "Posted and pinned."
                  : "Posted")}
        </Notice>
      ))}
      {resolve.error && <Notice tone="error">{resolve.error.message}</Notice>}
      {data.requests.length > 0 && (
        <div className="actions">
          {data.hollows.map((ring) => {
            const count = data.requests.filter(
              (request) => request.hollow_id === ring.id,
            ).length;
            return count ? (
              <Badge key={ring.id}>
                <HollowValue id={ring.id} catalog={data.hollows} /> · {count}
              </Badge>
            ) : null;
          })}
        </div>
      )}
      <Panel>
        <Table
          label="Hollow requests"
          headers={["Hollow", "Player", "Note", "Status", "Actions"]}
          empty="No hollow requests."
          rows={data.requests.map((request) => ({
            key: `${request.user_id}:${request.hollow_id}`,
            cells: [
              <HollowValue
                key="hollow"
                id={request.hollow_id}
                catalog={data.hollows}
              />,
              request.name,
              request.note || "—",
              data.hollows.find((ring) => ring.id === request.hollow_id)
                ?.enabled ? (
                <Badge key="status" tone="success">
                  Available
                </Badge>
              ) : (
                <Badge key="status">Requested</Badge>
              ),
              <div key="actions" className="actions">
                <Button
                  disabled={settling(request)}
                  onClick={settle(request, "resolved")}
                >
                  Resolve
                </Button>
                <Button
                  variant="quiet"
                  disabled={settling(request)}
                  onClick={settle(request, "dismissed")}
                >
                  Dismiss
                </Button>
              </div>,
            ],
          }))}
        />
      </Panel>
      {panel && (
        <Modal
          title="Post and pin service panel"
          onClose={() => setPanel(false)}
          busy={write.isPending}
        >
          <form
            className="stack"
            onSubmit={async (e) => {
              const fields = formData(e);
              try {
                await write.mutateAsync({
                  action: "panel",
                  channelId: fields.get("channelId"),
                });
                setPanel(false);
              } catch {}
            }}
          >
            <Field label="Service channel">
              <Options
                options={data.channels}
                name="channelId"
                empty="Choose channel"
                defaultValue={data.settings.announcementChannelId}
                required
              />
            </Field>
            {write.error && <Notice tone="error">{write.error.message}</Notice>}
            <Button type="submit" variant="primary" disabled={write.isPending}>
              Post and pin
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}

export function Settings() {
  return (
    <DashboardContent>
      {(data) => <SettingsContent data={data} />}
    </DashboardContent>
  );
}

const numbers = [
  ["slotMinutes", "Minutes per slot", 1, 30],
  ["maxSlots", "Maximum slots", 1, 20],
  ["bookingCloseMinutes", "Booking closes (min)", 0, 1440],
  ["cancellationCloseMinutes", "Cancellation closes (min)", 0, 1440],
  ["announcementDaysBefore", "Post days before (0 = now)", 0, 60],
  ["cyclesPerBlade", "Default passes per blade", 1, 20],
  ["lowRingPercent", "Low ring life (%)", 0, 50],
] as const;

function NumberField({
  name,
  label,
  min,
  max,
  value,
}: {
  name: string;
  label: string;
  min: number;
  max: number;
  value: number;
}) {
  return (
    <Field label={label}>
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

function SettingsContent({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const servers = useQuery(serversQuery());
  const save = useWrite(guild, data.csrf);
  const pool = useWrite(guild, data.csrf);
  const [leavePool, setLeavePool] = useState<string>();
  const members = data.equipment?.members ?? [];
  const sources = (servers.data?.servers ?? []).filter(
    (server) => server.id !== guild && server.manager !== false,
  );
  const source = sources.find((server) => members.includes(server.id));
  const numeric = (slice: (typeof numbers)[number][]) =>
    slice.map(([name, label, min, max]) => (
      <NumberField
        key={name}
        name={name}
        label={label}
        min={min}
        max={max}
        value={data.settings[name]}
      />
    ));
  return (
    <>
      <PageHeading title="Settings" />
      <form
        className="stack"
        onSubmit={(e) => {
          const form = formData(e);
          const values = Object.fromEntries(form);
          const integers = Object.fromEntries(
            numbers.map(([name]) => [name, Number(form.get(name))]),
          );
          save.mutate({
            action: "settings",
            settings: { ...values, ...integers },
          });
        }}
      >
        <fieldset
          disabled={!data.actor.admin || save.isPending}
          className="panel-grid"
        >
          <Panel title="Access">
            <div className="form-grid">
              {[
                ["organizerRoleId", "Organizer role", "Every member"],
                ["operatorRoleId", "Operator role", "Server managers"],
                ["priorityRoleId", "Default priority role", "None"],
                ["bookingRoleId", "Who can reserve", "Every member"],
              ].map(([name, label, empty]) => (
                <Field key={name} label={label ?? ""}>
                  <Options
                    options={data.roles}
                    name={name}
                    empty={empty}
                    defaultValue={
                      data.settings[name as keyof typeof data.settings]
                    }
                  />
                </Field>
              ))}
            </div>
          </Panel>
          <Panel title="Bookings">
            <div className="form-grid">
              {numeric(numbers.slice(0, 4))}
              <Field label="Time zone" className="wide-field">
                <input
                  name="timeZone"
                  list="server-time-zones"
                  required
                  defaultValue={data.settings.timeZone ?? DEFAULT_TIMEZONE}
                  autoComplete="off"
                  maxLength={64}
                />
              </Field>
              <datalist id="server-time-zones">
                {[
                  ...new Set([
                    DEFAULT_TIMEZONE,
                    "UTC",
                    ...Intl.supportedValuesOf("timeZone"),
                  ]),
                ].map((zone) => (
                  <option value={zone} key={zone} />
                ))}
              </datalist>
            </div>
          </Panel>
          <Panel title="Announcements">
            <div className="form-grid">
              <Field label="Default channel">
                <Options
                  options={data.channels}
                  name="announcementChannelId"
                  empty="None"
                  defaultValue={data.settings.announcementChannelId}
                />
              </Field>
              {numeric(numbers.slice(4, 5))}
            </div>
          </Panel>
          <Panel title="Ring defaults">
            <div className="form-grid">{numeric(numbers.slice(5))}</div>
          </Panel>
          <div className="actions">
            <Button type="submit" variant="primary">
              Save settings
            </Button>
          </div>
        </fieldset>
        {!data.actor.admin && (
          <Notice>Server managers can change settings.</Notice>
        )}
        {save.error && <Notice tone="error">{save.error.message}</Notice>}
        {save.isSuccess && <Notice tone="success">Settings saved.</Notice>}
      </form>
      <Panel
        title="Equipment pool"
        actions={
          <Badge>
            {members.length > 1
              ? `Shared · ${members.length} servers`
              : "Own equipment"}
          </Badge>
        }
      >
        {data.equipment.exclusive ? (
          <span>Sharing permanently disabled.</span>
        ) : (
          <form
            className="inline-form"
            key={data.equipment?.epoch}
            onSubmit={(e) => {
              const fields = formData(e);
              if (
                fields.get("sourceGuildId") === "own" &&
                data.equipment.shared
              ) {
                setLeavePool(data.equipment.id);
                return;
              }
              pool.mutate({
                action: "equipment-pool",
                sourceGuildId: fields.get("sourceGuildId"),
              });
            }}
          >
            <Field label="Equipment">
              <Options
                disabled={!data.actor.admin || pool.isPending}
                options={[
                  { id: "own", name: "Own equipment" },
                  ...sources.map((server) => ({
                    id: server.id,
                    name: `Share with ${server.name}`,
                  })),
                ]}
                name="sourceGuildId"
                empty="Choose equipment"
                defaultValue={source?.id ?? (members.length > 1 ? "" : "own")}
                required
              />
            </Field>
            <Button
              type="submit"
              disabled={!data.actor.admin || pool.isPending}
            >
              Save equipment pool
            </Button>
          </form>
        )}
        {leavePool && (
          <Modal
            title="Permanently leave shared equipment?"
            busy={pool.isPending}
            onClose={() => setLeavePool(undefined)}
          >
            <p>
              This server will use its own rings. It cannot share equipment
              again. The shared pool keeps its ring counts and history.
            </p>
            {pool.error && <Notice tone="error">{pool.error.message}</Notice>}
            <div className="actions">
              <Button onClick={() => setLeavePool(undefined)}>Cancel</Button>
              <Button
                variant="danger"
                disabled={pool.isPending}
                onClick={() =>
                  pool.mutate(
                    {
                      action: "equipment-pool",
                      sourceGuildId: "own",
                      confirmLeavePool: leavePool,
                    },
                    { onSuccess: () => setLeavePool(undefined) },
                  )
                }
              >
                Leave permanently
              </Button>
            </div>
          </Modal>
        )}
        {pool.error && <Notice tone="error">{pool.error.message}</Notice>}
        {pool.isSuccess && (
          <Notice tone="success">Equipment pool saved.</Notice>
        )}
      </Panel>
    </>
  );
}
