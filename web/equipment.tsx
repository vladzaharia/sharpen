import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { CYCLES, counted, cyclesLeft, OFFER_SETTING_LABELS } from "../src/copy";
import { moduleOn, offersEnabled } from "../src/core/module-registry";
import { OFFERS_LIVE } from "../src/core/offers";
import { DEFAULT_TIMEZONE } from "../src/zones";
import {
  type Dashboard,
  type ManagerSettings,
  type SettingsData,
  serversQuery,
} from "./client";
import { DashboardContent, SettingsReadContent } from "./dashboard";
import { AccessPanel, ModuleSwitches } from "./settings";
import { LeagueConnectionPanel } from "./team/league";
import { MessageDefaultsPanel, QuietHoursPanel } from "./team/messages";
import {
  Badge,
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
  Options,
  PageHeading,
  Panel,
  STATUS,
  type Status,
  StatusBadge,
  Table,
  type Tone,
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
  const left = remaining(ring);
  const capacity = ring.cycle_capacity ?? 320;
  if (!left) return "empty";
  return (left / capacity) * 100 <= lowPercent ? "low" : undefined;
}

function lifeTone(status?: Status): Tone {
  return status ? STATUS[status].tone : "neutral";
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
      <PageHeading title="Hollows">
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
                        ≈{Math.floor(left / (data.settings.cyclesPerBlade * 2))}{" "}
                        pairs
                      </span>
                    </span>
                  </div>
                  <Guide ring={ring} />
                  <span className="ring-status">
                    {status && <StatusBadge status={status} />}
                  </span>
                  <div className="actions ring-actions">
                    <Button
                      variant={status === "empty" ? "primary" : "secondary"}
                      onClick={() => choose({ kind: "replace", ring })}
                    >
                      Replace ring
                    </Button>
                    <Button
                      variant={status === "empty" ? "secondary" : "quiet"}
                      onClick={() => choose({ kind: "remaining", ring })}
                    >
                      Set remaining
                    </Button>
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
          onClose={choose}
          busy={write.isPending}
          error={write.error}
        >
          <div className="record">
            <HollowValue id={action.ring.id} catalog={data.hollows} />
            <Badge
              tone={lifeTone(
                lifeStatus(action.ring, data.settings.lowRingPercent),
              )}
            >
              {cyclesLeft(remaining(action.ring))}
            </Badge>
          </div>
        </ConfirmDialog>
      )}
      {action && action.kind !== "replace" && (
        <Modal
          title={ACTION_TITLES[action.kind]}
          onClose={choose}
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
                  <Badge
                    tone={lifeTone(
                      lifeStatus(action.ring, data.settings.lowRingPercent),
                    )}
                  >
                    {cyclesLeft(remaining(action.ring))}
                  </Badge>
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
      <PageHeading title="Hollow requests" />
      {data.requests.length > 0 && (
        <div className="actions">
          {data.hollows.map((ring) => {
            const count = data.requests.filter(
              (request) => request.hollow_id === ring.id,
            ).length;
            return count ? (
              <Badge key={ring.id}>
                <HollowValue id={ring.id} catalog={data.hollows} /> · {count}{" "}
                {count === 1 ? "request" : "requests"}
              </Badge>
            ) : null;
          })}
        </div>
      )}
      <Panel data-tour="requests-list">
        <Table
          label="Hollow requests"
          headers={["Hollow", "Player", "Note", "Actions"]}
          empty="No hollow requests."
          rows={data.requests.map((request) => ({
            key: `${request.user_id}:${request.hollow_id}`,
            cells: [
              <span key="hollow" className="actions">
                <HollowValue id={request.hollow_id} catalog={data.hollows} />
                {Boolean(
                  data.hollows.find((ring) => ring.id === request.hollow_id)
                    ?.enabled,
                ) && <Badge tone="success">Available</Badge>}
              </span>,
              request.name,
              request.note || "—",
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
    </>
  );
}

export function Settings() {
  return (
    <SettingsReadContent>
      {(data) =>
        data.scope === "manager" ? (
          <SettingsContent data={data as ManagerSettings} />
        ) : (
          <PostsSettings data={data} />
        )
      }
    </SettingsReadContent>
  );
}

const numbers = [
  ["slotMinutes", "Slot length", "min", 1, 30],
  ["maxSlots", "Max slots", "", 1, 20],
  ["bookingCloseMinutes", "Booking cutoff", "min", 0, 1440],
  ["cancellationCloseMinutes", "Cancel cutoff", "min", 0, 1440],
  ["announcementDaysBefore", "Post", "days before", 0, 60],
  ["cyclesPerBlade", "Passes", "per blade", 1, 20],
  ["lowRingPercent", "Low ring", "%", 0, 50],
] as const;

const offerNumbers = [
  [
    "offerHoldDays",
    OFFER_SETTING_LABELS.offerHoldDays,
    "days after a sharpen",
    7,
    28,
  ],
  ["offerExtra", OFFER_SETTING_LABELS.offerExtra, "", 0, 3],
  [
    "offerSweepHours",
    OFFER_SETTING_LABELS.offerSweepHours,
    "hours before",
    6,
    72,
  ],
] as const;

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

const zoneName = (id: string) => {
  const city = id.split("/").pop()?.replaceAll("_", " ") ?? id;
  if (id === "UTC") return "UTC";
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: id,
    timeZoneName: "longGeneric",
  })
    .formatToParts(0)
    .find((item) => item.type === "timeZoneName")?.value;
  return part ? `${city} · ${part}` : city;
};

const ZONES = [
  ...new Set([DEFAULT_TIMEZONE, "UTC", ...Intl.supportedValuesOf("timeZone")]),
]
  .map((id) => ({ id, name: zoneName(id) }))
  .sort((a, b) => a.name.localeCompare(b.name));

function ZoneField({ defaultValue }: { defaultValue: string }) {
  const known = ZONES.some((zone) => zone.id === defaultValue);
  return (
    <Field label="Time zone" className="zone-field">
      <Options
        name="timeZone"
        required
        defaultValue={defaultValue}
        options={
          known ? ZONES : [{ id: defaultValue, name: defaultValue }, ...ZONES]
        }
      />
    </Field>
  );
}

/** A sharpener who is not a manager sees Sharpening › Posts only. */
function PostsSettings({
  data,
}: {
  data: Extract<SettingsData, { scope: "posts" }>;
}) {
  const channel = (id: string | null | undefined) =>
    data.channels.find((c) => c.id === id)?.name ?? id;
  return (
    <>
      <PageHeading title="Settings" />
      <Panel title="Announcements">
        <div className="record-list">
          <div className="record">
            <span className="record-label">
              <strong>Channel</strong>
              <span>
                {data.settings.announcementChannelId
                  ? `#${channel(data.settings.announcementChannelId)}`
                  : "None"}
              </span>
            </span>
          </div>
          <div className="record">
            <span className="record-label">
              <strong>Post</strong>
              <span>
                {counted(data.settings.announcementDaysBefore, "day")} before
              </span>
            </span>
          </div>
          {data.panels.map((post) => (
            <div className="record" key={post.id}>
              <span className="record-label">
                <strong>Service panel · #{channel(post.channel_id)}</strong>
                {post.last_error && <span>{post.last_error}</span>}
              </span>
              {post.last_error ? (
                <StatusBadge status="post-failed" />
              ) : post.pin === -1 ? (
                <Badge tone="warning">Pin failed</Badge>
              ) : null}
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}

function SettingsContent({ data }: { data: ManagerSettings }) {
  const { guild } = useWorkspace();
  const servers = useQuery(serversQuery());
  const save = useWrite(guild, data.csrf);
  const pool = useWrite(guild, data.csrf);
  const panel = useWrite(guild, data.csrf);
  const [leavePool, setLeavePool] = useState<string>();
  const [posting, setPosting] = useState(false);
  const members = data.equipment?.members ?? [];
  const sources = (servers.data?.servers ?? []).filter(
    (server) => server.id !== guild && server.manager !== false,
  );
  const source = sources.find((server) => members.includes(server.id));
  const poolValue = source?.id ?? (members.length > 1 ? "" : "own");
  const numeric = (slice: (typeof numbers)[number][]) =>
    slice.map(([name, label, suffix, min, max]) => (
      <NumberField
        key={name}
        name={name}
        label={label}
        suffix={suffix}
        min={min}
        max={max}
        value={data.settings[name]}
      />
    ));
  const admin = data.actor.admin;
  const locked = !admin || save.isPending;
  // Sharpening's sections leave with the module, as on Discord; their stored values stay.
  const sharpening = moduleOn(data, "sharpening");
  return (
    <>
      <PageHeading title="Settings">
        <Button
          type="submit"
          form="settings-form"
          variant="primary"
          disabled={!admin || save.isPending}
        >
          Save settings
        </Button>
      </PageHeading>
      {!admin && <Notice>Server managers can change settings.</Notice>}
      <div className="panel-grid">
        <ModuleSwitches data={data} />
        {data.messageDefaults && (
          <>
            <QuietHoursPanel
              csrf={data.csrf}
              start={data.settings.team.quietStart}
              end={data.settings.team.quietEnd}
              channel={data.settings.team.alertsChannelId ?? null}
              channels={data.channels}
              editable={admin}
            />
            <MessageDefaultsPanel
              csrf={data.csrf}
              defaults={data.messageDefaults}
              editable={admin}
            />
            <LeagueConnectionPanel
              csrf={data.csrf}
              scope={data.settings.team.fetchScope}
              editable={admin}
            />
          </>
        )}
        <Form
          id="settings-form"
          className="settings-form"
          onSubmit={(e) => {
            const form = formData(e);
            const values = Object.fromEntries(form);
            const integers = Object.fromEntries(
              numbers
                .filter(([name]) => form.has(name))
                .map(([name]) => [name, Number(form.get(name))]),
            );
            const offers = offerNumbers.filter(([name]) => form.has(name));
            for (const [name] of offerNumbers) delete values[name];
            delete values.sourceGuildId;
            const chosen = form.get("sourceGuildId");
            save.mutate(
              {
                action: "settings",
                settings: {
                  ...values,
                  ...integers,
                  managerRoleIds: form.getAll("managerRoleIds"),
                  ...(offers.length && {
                    sharpening: Object.fromEntries(
                      offers.map(([name]) => [name, Number(form.get(name))]),
                    ),
                  }),
                },
              },
              {
                onSuccess: () => toast("Settings saved."),
                onError: (error) => toast(error.message, "error"),
              },
            );
            if (typeof chosen !== "string" || chosen === poolValue) return;
            if (chosen === "own" && data.equipment.shared)
              setLeavePool(data.equipment.id);
            else
              pool.mutate(
                { action: "equipment-pool", sourceGuildId: chosen },
                {
                  onSuccess: () => toast("Equipment pool saved."),
                  onError: (error) => toast(error.message, "error"),
                },
              );
          }}
        >
          <AccessPanel
            data={data}
            sharpening={sharpening}
            locked={locked}
            error={
              save.error
                ? {
                    message: save.error.message,
                    field: (save.error as { field?: string }).field,
                  }
                : undefined
            }
          />
          {sharpening && (
            <>
              <Panel title="Bookings">
                <fieldset disabled={locked} className="form-grid">
                  {[
                    ["priorityRoleId", "Priority", "None"],
                    ["bookingRoleId", "Reserve", "Every member"],
                  ].map(([name, label, empty]) => (
                    <Field key={name} label={label ?? ""}>
                      <Options
                        options={data.roles}
                        name={name}
                        empty={empty}
                        defaultValue={
                          data.settings[
                            name as "priorityRoleId" | "bookingRoleId"
                          ]
                        }
                      />
                    </Field>
                  ))}
                  {numeric(numbers.slice(0, 4))}
                  {data.equipment && !data.equipment.exclusive && (
                    <Field label="Equipment">
                      <Options
                        disabled={!admin}
                        options={[
                          { id: "own", name: "Own equipment" },
                          ...sources.map((server) => ({
                            id: server.id,
                            name: server.name,
                          })),
                        ]}
                        name="sourceGuildId"
                        empty="Choose equipment"
                        key={data.equipment.epoch}
                        defaultValue={poolValue}
                        required
                      />
                    </Field>
                  )}
                  <ZoneField
                    defaultValue={data.settings.timeZone ?? DEFAULT_TIMEZONE}
                  />
                </fieldset>
              </Panel>
              <Panel
                title="Announcements"
                actions={
                  <Button
                    onClick={() => {
                      panel.reset();
                      setPosting(true);
                    }}
                  >
                    Post service panel
                  </Button>
                }
              >
                <fieldset disabled={locked} className="form-grid">
                  <Field label="Channel">
                    <Options
                      options={data.channels}
                      name="announcementChannelId"
                      empty="None"
                      defaultValue={data.settings.announcementChannelId}
                    />
                  </Field>
                  {numeric(numbers.slice(4, 5))}
                </fieldset>
                {data.panels.length > 0 && (
                  <div className="record-list">
                    {data.panels.map((post) => (
                      <div className="record" key={post.id}>
                        <span className="record-label">
                          <strong>
                            Service panel · #
                            {data.channels.find((c) => c.id === post.channel_id)
                              ?.name ?? post.channel_id}
                          </strong>
                          {post.last_error && <span>{post.last_error}</span>}
                        </span>
                        {post.last_error ? (
                          <StatusBadge status="post-failed" />
                        ) : !post.message_id ? (
                          <Badge>Posting</Badge>
                        ) : post.pin === -1 ? (
                          <Badge tone="warning">Pin failed</Badge>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
              <Panel title="Ring defaults">
                <fieldset disabled={locked} className="form-grid">
                  {numeric(numbers.slice(5))}
                </fieldset>
              </Panel>
            </>
          )}
          {OFFERS_LIVE && offersEnabled(data) && (
            <Panel title="Offers">
              <fieldset disabled={locked} className="form-grid form-grid--one">
                {offerNumbers.map(([name, label, suffix, min, max]) => (
                  <NumberField
                    key={name}
                    name={name}
                    label={label}
                    suffix={suffix}
                    min={min}
                    max={max}
                    value={data.settings.sharpening[name]}
                  />
                ))}
              </fieldset>
            </Panel>
          )}
        </Form>
      </div>
      {leavePool && (
        <ConfirmDialog
          title="Permanently leave shared equipment?"
          tone="danger"
          confirm="Leave permanently"
          busy={pool.isPending}
          error={pool.error}
          onClose={() => setLeavePool(undefined)}
          onConfirm={() =>
            pool.mutate(
              {
                action: "equipment-pool",
                sourceGuildId: "own",
                confirmLeavePool: leavePool,
              },
              {
                onSuccess: () => {
                  setLeavePool(undefined);
                  toast("Sharing permanently disabled.");
                },
              },
            )
          }
        >
          <p>Leaving cannot be undone.</p>
        </ConfirmDialog>
      )}
      {posting && (
        <Modal
          title="Post service panel"
          onClose={() => setPosting(false)}
          busy={panel.isPending}
          footer={
            <Button
              type="submit"
              form="panel-form"
              variant="primary"
              disabled={panel.isPending}
            >
              Post and pin
            </Button>
          }
        >
          <Form
            id="panel-form"
            className="stack"
            onSubmit={async (e) => {
              const fields = formData(e);
              try {
                await panel.mutateAsync({
                  action: "panel",
                  channelId: fields.get("channelId"),
                });
                setPosting(false);
                toast("Posting service panel.");
              } catch {}
            }}
          >
            <Field label="Channel">
              <Options
                options={data.channels}
                name="channelId"
                empty="Choose channel"
                defaultValue={data.settings.announcementChannelId}
                required
              />
            </Field>
            {panel.error && <Notice tone="error">{panel.error.message}</Notice>}
          </Form>
        </Modal>
      )}
    </>
  );
}
