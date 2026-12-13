import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { CYCLES_LEFT, cycles, cyclesLeft } from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { useDashboardRefresh, useWorkDialog } from "./apps/sharpening/dialog";
import { RequestList } from "./apps/sharpening/requests";
import {
  available,
  capacity,
  type Ring,
  type RingChange,
  RingDetails,
  RingHistory,
  RingList,
  remaining,
} from "./apps/sharpening/rings";
import { ApiError, type Dashboard } from "./client";
import { DashboardContent } from "./dashboard";
import { hollows as hollowsPage } from "./navigation";
import { grindPaths } from "./routes";
import { WorkControls, WorkStyles } from "./sharpening";
import { plural } from "./team-badges";
import { useTourPlan } from "./tour/context";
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
  Sheet,
  StatusBadge,
  toast,
} from "./ui";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

type RingAction = RingChange | { kind: "availability" | "usage" | "history" };
type ReviewedRing = RingAction & { equipmentEpoch: number; catalog: Ring[] };

function ringChanged(action: ReviewedRing, data: Dashboard, selected?: Ring) {
  if (action.equipmentEpoch !== data.equipment.epoch)
    return { message: "The equipment pool changed." };
  if (selected) {
    const current = data.hollows.find((ring) => ring.id === selected.id);
    if (!current || current.generation !== selected.generation)
      return { message: "This ring was replaced." };
    if (
      (action.kind === "replace" || action.kind === "remaining") &&
      remaining(current) !== remaining(selected)
    )
      return { message: "The cycle count changed." };
  }
  if (
    action.kind === "availability" &&
    action.catalog.some(
      (previous) =>
        previous.enabled !==
        data.hollows.find((ring) => ring.id === previous.id)?.enabled,
    )
  )
    return { message: "Availability changed." };
  return null;
}

function UsageFields({
  catalog,
  hollow,
  onHollow,
  defaults,
  ring,
  busy,
}: {
  catalog: Ring[];
  hollow: string;
  onHollow: (id: string) => void;
  defaults: number;
  ring?: Ring;
  busy: boolean;
}) {
  const [passes, setPasses] = useState(String(defaults));
  const [pairs, setPairs] = useState("1");
  return (
    <WorkControls
      identify="compact"
      ring={ring && { remaining: remaining(ring) }}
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
  details: "Ring details",
  history: "Ring history",
  availability: "Manage availability",
  usage: "Record usage",
  remaining: "Set remaining",
  replace: "Replace ring",
} as const;

export function Hollows() {
  const { guild } = useWorkspace();
  return (
    <DashboardContent>
      {(data) =>
        data.schedulingOnly || !moduleOn(data, "sharpening") ? (
          <Empty>Sharpening access required.</Empty>
        ) : (
          <HollowInventory key={guild} data={data} />
        )
      }
    </DashboardContent>
  );
}

function HollowInventory({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf);
  const search = useSearch({ strict: false });
  const {
    grind,
    value: action,
    show: setAction,
  } = useWorkDialog<ReviewedRing>();
  const [hollow, setHollow] = useState("");
  const selected =
    action &&
    ("ring" in action
      ? action.ring
      : action.kind === "usage"
        ? action.catalog.find((item) => item.id === hollow)
        : undefined);
  const stale =
    write.error instanceof ApiError &&
    (write.error.field === "equipmentEpoch" ||
      write.error.field === "generation")
      ? write.error
      : action && ringChanged(action, data, selected);
  const refresh = useDashboardRefresh(() => choose());
  const owned = data.hollows.filter((item) => item.enabled);
  useTourPlan(
    "officeRing",
    grind
      ? undefined
      : stale || !data.hollows.length
        ? { steps: [] }
        : {
            subject: [
              data.equipment.epoch,
              ...owned.map(
                (ring) => `${ring.id}:${ring.generation}:${remaining(ring)}`,
              ),
            ].join("/"),
            steps: [
              ...(owned.length ? ["office-ring-cycles"] : []),
              "hollows-availability",
              "office-common-hollows",
            ],
          },
  );
  function choose(next?: RingAction) {
    write.reset();
    setAction(
      next && {
        ...next,
        equipmentEpoch: data.equipment.epoch,
        catalog: data.hollows,
      },
    );
    setHollow(
      owned.find(available)?.id ?? owned[0]?.id ?? data.hollows[0]?.id ?? "",
    );
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    const form = formData(event);
    if (!action || stale || write.isPending) return;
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
          generation: selected?.generation,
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
    if (stale || write.isPending) return;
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
  const availability = (
    <Button
      variant={owned.length ? "secondary" : "primary"}
      data-tour="hollows-availability"
      aria-haspopup="dialog"
      onClick={() => choose({ kind: "availability" })}
    >
      Manage availability
    </Button>
  );
  const catalog = action?.catalog ?? data.hollows;
  const history = data.ringHistory.length > 0 && (
    <Button
      variant="quiet"
      data-tour={grind ? "grind-ring-history" : "office-ring-history"}
      aria-haspopup="dialog"
      onClick={() => choose({ kind: "history" })}
    >
      Ring history <ChevronRight size={17} aria-hidden />
    </Button>
  );
  return (
    <>
      <WorkStyles />
      <PageHeading title={hollowsPage.label}>
        <Button
          variant="primary"
          data-tour="hollows-record"
          aria-haspopup="dialog"
          disabled={!owned.length}
          onClick={() => choose({ kind: "usage" })}
        >
          <Plus size={17} aria-hidden /> Record usage
        </Button>
      </PageHeading>
      {!owned.length && (
        <div data-tour="hollows-start">
          <Empty
            action={
              <>
                {availability}
                {!grind && history}
              </>
            }
          >
            No active rings.
          </Empty>
        </div>
      )}
      {owned.length > 0 && (
        <>
          {grind ? (
            <div className="grind-section-line">
              <h2>Ring life</h2>
              {data.requests.length > 0 && (
                <Link
                  className="button button--quiet"
                  to={grindPaths.requests}
                  search={scopedSearch(search, guild)}
                >
                  {plural(data.requests.length, "request")}{" "}
                  <ArrowRight size={17} aria-hidden />
                </Link>
              )}
            </div>
          ) : (
            <div className="stock-heading">
              <h2>Ring life</h2>
              <div className="actions">
                {history}
                {availability}
              </div>
            </div>
          )}
          <RingList
            rings={owned}
            settings={data.settings}
            grind={grind}
            choose={choose}
          />
        </>
      )}
      {grind && (owned.length > 0 || history) && (
        <div className="grind-stock-actions">
          {owned.length > 0 && availability}
          {history}
        </div>
      )}
      {!stale && action?.kind === "history" && (
        <Sheet title="Ring history" onClose={() => choose()}>
          {data.ringHistory.length === 100 && (
            <strong>Latest 100 replacements</strong>
          )}
          <RingHistory data={data} />
        </Sheet>
      )}
      {!stale && action?.kind === "details" && (
        <RingDetails
          ring={
            data.hollows.find((ring) => ring.id === action.ring.id) ??
            action.ring
          }
          lowPercent={data.settings.lowRingPercent}
          choose={choose}
          close={() => choose()}
        />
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
          title="Replace this ring?"
          confirm="Replace ring"
          cancel="Keep ring"
          onConfirm={() => void replace(action.ring, action.equipmentEpoch)}
          onClose={() => choose()}
          busy={write.isPending}
          error={write.error}
        >
          <HollowValue id={action.ring.id} catalog={catalog} />
          <dl className="work-facts">
            <div>
              <dt>
                {remaining(action.ring) ? "Cycles discarded" : CYCLES_LEFT}
              </dt>
              <dd>{remaining(action.ring)}</dd>
            </div>
            <div>
              <dt>New ring</dt>
              <dd>{cycles(capacity(action.ring))}</dd>
            </div>
          </dl>
        </ConfirmDialog>
      )}
      {!stale &&
        action &&
        (action.kind === "availability" ||
          action.kind === "usage" ||
          action.kind === "remaining") && (
          <Modal
            title={
              grind && action.kind === "usage"
                ? "Completed pairs"
                : ACTION_TITLES[action.kind]
            }
            onClose={() => choose()}
            busy={write.isPending}
            wide={action.kind === "availability"}
            footer={
              <>
                {!grind && (
                  <Button
                    variant="quiet"
                    disabled={write.isPending}
                    onClick={() => choose()}
                  >
                    Cancel
                  </Button>
                )}
                <Button
                  type="submit"
                  form="ring-form"
                  variant="primary"
                  disabled={write.isPending}
                  data-tour={
                    action.kind === "availability"
                      ? "availability-save"
                      : undefined
                  }
                >
                  {action.kind === "availability"
                    ? "Save"
                    : ACTION_TITLES[action.kind]}
                </Button>
              </>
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
                    <legend
                      data-tour={grind ? undefined : "office-common-hollows"}
                    >
                      Common hollows
                    </legend>
                    <RingChoices
                      rings={catalog.filter((ring) => ring.common)}
                      catalog={catalog}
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
                      rings={catalog.filter(
                        (ring) => !ring.common && ring.kind === "Radius",
                      )}
                      catalog={catalog}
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
                      rings={catalog.filter(
                        (ring) => !ring.common && ring.kind === "FIRE",
                      )}
                      catalog={catalog}
                    />
                  </details>
                </>
              )}
              {action.kind === "usage" && (
                <UsageFields
                  catalog={[
                    ...catalog.filter((ring) => ring.enabled),
                    ...catalog.filter((ring) => !ring.enabled),
                  ]}
                  hollow={hollow}
                  onHollow={setHollow}
                  defaults={data.settings.cyclesPerBlade}
                  ring={data.hollows.find((ring) => ring.id === hollow)}
                  busy={write.isPending}
                />
              )}
              {action.kind === "remaining" && (
                <>
                  <div className="record">
                    <HollowValue id={action.ring.id} catalog={catalog} />
                    <span className="muted">
                      {cyclesLeft(remaining(action.ring))}
                    </span>
                  </div>
                  <NumberField
                    name="remaining"
                    label="New count"
                    suffix={`of ${capacity(action.ring)}`}
                    min={0}
                    max={capacity(action.ring)}
                    value={remaining(action.ring)}
                  />
                </>
              )}
              {write.error && (
                <Notice tone="error">{write.error.message}</Notice>
              )}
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
            {ring.enabled && !remaining(ring) ? (
              <StatusBadge status="empty" />
            ) : null}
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
  const { guild } = useWorkspace();
  return (
    <DashboardContent>
      {(data) =>
        data.schedulingOnly || !moduleOn(data, "sharpening") ? (
          <Empty>Sharpening access required.</Empty>
        ) : (
          <RequestList key={guild} data={data} />
        )
      }
    </DashboardContent>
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
