import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { Plus, Printer } from "lucide-react";
import {
  type FormEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { clock } from "../src/core/game-clock";
import type { Profile } from "../src/profiles";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { useWorkDialog } from "./apps/sharpening/dialog";
import { LabelWorkspace } from "./apps/sharpening/label-editor";
import { batchStickers, usePrint } from "./apps/sharpening/label-print";
import { JerseyDisc } from "./brand";
import { get, type LabelInventory, profileQuery, workspaceKey } from "./client";
import { QueryContent, QueryFailure } from "./dashboard";
import { FilterBar, ListRow, RowList } from "./list";
import { Identity } from "./player";
import { grindPaths } from "./routes";
import { WorkStyles } from "./sharpening";
import { plural } from "./team-badges";
import {
  Button,
  Empty,
  Failure,
  Field,
  Form,
  formData,
  Modal,
  Notice,
  PageHeading,
  Panel,
  Pending,
  StatusBadge,
  toast,
} from "./ui";
import { useDraftPage } from "./use-current-page";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

declare module "@tanstack/react-router" {
  interface HistoryState {
    labelFromList?: true;
  }
}

function batchDate(ms: number, timeZone = DEFAULT_TIMEZONE) {
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
  }).format(ms);
  return `${date}, ${clock(ms / 1000, timeZone)}`;
}

export function Labels() {
  const { guild } = useWorkspace();
  const { batch } = useSearch({ strict: false });
  return <LabelInventoryPage key={`${guild}:${batch ?? ""}`} guild={guild} />;
}

function LabelInventoryPage({ guild }: { guild: string }) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const values = {
    q: search.q,
    state: search.state,
    batch: search.batch,
    offset: search.offset,
  };
  const target = useQuery({
    ...profileQuery(guild, search.id),
    enabled: Boolean(search.id),
    refetchOnMount: "always",
  });
  const inventory = useQuery({
    queryKey: [...workspaceKey(guild), "labels", values],
    queryFn: ({ signal }) =>
      get<LabelInventory>("/api/labels", { guild, values, signal }),
    placeholderData: keepPreviousData,
  });
  const initialPlayer = search.id ? target.data?.profile : undefined;
  if (
    search.id &&
    (!target.isFetchedAfterMount ||
      target.error ||
      initialPlayer?.discord_id !== search.id)
  )
    return (
      <Modal
        title="Labels"
        onClose={() =>
          void navigate({
            to: ".",
            search: scopedSearch(search, guild, values),
            replace: true,
          })
        }
      >
        {target.isFetching ? (
          <Pending />
        ) : (
          <Failure
            error={target.error ?? new Error("Player unavailable.")}
            retry={() => void target.refetch()}
          />
        )}
      </Modal>
    );
  if (inventory.error)
    return (
      <QueryFailure
        error={inventory.error}
        retry={() => void inventory.refetch()}
      />
    );
  return (
    <QueryContent query={inventory}>
      {(data) => (
        <LabelList
          data={data}
          pending={inventory.isPlaceholderData}
          initialPlayer={initialPlayer}
          code={search.code || initialPlayer?.codes[0]?.code}
        />
      )}
    </QueryContent>
  );
}

function LabelList({
  data,
  pending,
  initialPlayer,
  code,
}: {
  data: LabelInventory;
  pending: boolean;
  initialPlayer?: Profile;
  code?: string;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();
  const location = useLocation();
  const { markInput, isDraftCurrent } = useDraftPage();
  const { grind, value: creating, show } = useWorkDialog<true>();
  const path = grind ? grindPaths.labels : "/labels";
  const write = useWrite(guild, data.csrf, true);
  const sheet = usePrint(!code && !pending);
  const offset = Math.max(0, Math.floor(Number(search.offset) || 0));
  const batch = search.batch;
  const labelSearch = (values: Record<string, string | undefined>) =>
    scopedSearch(search, guild, {
      id: search.id,
      q: search.q,
      state: search.state,
      batch,
      offset: search.offset,
      ...values,
    });
  const [needle, setNeedle] = useState(search.q ?? "");
  const query = needle.trim() || undefined;
  const pushed = useRef(search.q || undefined);
  const filtering = Boolean(query || search.state || batch);
  const reading = pending || query !== (search.q || undefined);
  function filter(values: Record<string, string | undefined>, replace = false) {
    pushed.current = "q" in values ? values.q : query;
    void navigate({
      to: path,
      search: labelSearch({ offset: undefined, q: query, ...values }),
      replace,
    });
  }
  function clear() {
    setNeedle("");
    filter({ q: undefined, state: undefined, batch: undefined });
  }
  useEffect(() => {
    if (pushed.current === (search.q || undefined)) return;
    pushed.current = search.q || undefined;
    setNeedle(search.q ?? "");
  }, [search.q]);
  // A status or batch selection commits the pending search as one address.
  // biome-ignore lint/correctness/useExhaustiveDependencies: filter captures the current route, but this timer is only for an unpublished query.
  useEffect(() => {
    if (creating || code || query === (search.q || undefined)) return;
    const timer = setTimeout(() => {
      if (isDraftCurrent()) filter({ q: query }, true);
    }, 250);
    return () => clearTimeout(timer);
  }, [query, search.q, creating, code, isDraftCurrent]);

  const submitting = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = Boolean(creating);
    return () => {
      active.current = false;
    };
  }, [creating]);
  async function createBatch(event: FormEvent<HTMLFormElement>) {
    const fields = formData(event);
    if (submitting.current) return;
    submitting.current = true;
    try {
      const result = await write.mutateAsync({
        action: "label-create",
        count: Number(fields.get("count")),
      });
      if (
        !active.current ||
        router.history.location.state.key !== location.state.key
      )
        return;
      await navigate({
        to: path,
        search: scopedSearch(search, guild, {
          batch: result.batchId,
          id: search.id,
        }),
        replace: true,
      });
      toast("Label batch created.");
    } catch {
    } finally {
      submitting.current = false;
    }
  }
  const printBatch = () => {
    if (batch)
      void sheet.print((signal) => batchStickers(guild, batch, signal));
  };
  const create = (
    <Button
      data-tour={grind ? "grind-new-batch" : "office-new-batch"}
      aria-haspopup="dialog"
      variant="primary"
      disabled={sheet.printing}
      onClick={() => {
        write.reset();
        show(true);
      }}
    >
      <Plus size={17} aria-hidden /> {grind ? "New batch" : "Create batch"}
    </Button>
  );
  const empty = !reading && !data.labels.length && !filtering && !offset;
  const List = !reading && data.labels.length > 1 ? Panel : "div";
  const first = data.labels.find((label) => !label.revoked_at);
  const knownBatch = data.batches.some((item) => item.batch_id === batch);
  const canPrint = batch && (first || (knownBatch && (query || search.state)));
  const recent = data.batches.slice(0, 5);
  const batches = grind && recent.length > 1;
  return (
    <>
      <WorkStyles />
      <PageHeading title="Labels">{!empty && create}</PageHeading>
      <div className={batches ? "grind-labels" : "stack"}>
        <section className="stack label-inventory" aria-label="Label inventory">
          {initialPlayer && <Identity profile={initialPlayer} />}
          {!empty && (
            <FilterBar
              search={{
                placeholder: "Code or player",
                value: needle,
                onChange: (value) => {
                  markInput();
                  setNeedle(value);
                },
              }}
              selects={[
                {
                  label: "Status",
                  value: search.state || "",
                  onChange: (value) => filter({ state: value || undefined }),
                  empty: "All labels",
                  options: [
                    { value: "unassigned", label: "Unassigned" },
                    { value: "assigned", label: "Assigned" },
                    { value: "revoked", label: "Revoked" },
                  ],
                },
                {
                  label: "Batch",
                  value: batch || "",
                  onChange: (value) => filter({ batch: value || undefined }),
                  empty: "All batches",
                  options: [
                    ...(batch && !knownBatch
                      ? [{ value: batch, label: "Selected batch" }]
                      : []),
                    ...data.batches.map((value) => ({
                      value: value.batch_id,
                      label: `${value.count} · ${batchDate(value.created_at, data.timeZone)}`,
                    })),
                  ],
                },
              ]}
            />
          )}
          {filtering && !!(data.labels.length || batch) && (
            <div className="spread label-filters">
              <Button variant="quiet" onClick={clear}>
                Clear filters
              </Button>
              {canPrint && (
                <Button
                  data-tour={grind ? "grind-print-batch" : "office-print-batch"}
                  disabled={sheet.printing || reading}
                  onClick={printBatch}
                >
                  <Printer size={16} aria-hidden /> Print batch
                </Button>
              )}
            </div>
          )}
          {sheet.error && <Notice tone="error">{sheet.error.message}</Notice>}
          <List className="labels">
            {reading ? (
              <Pending />
            ) : !data.labels.length ? (
              <Empty
                action={
                  empty ? (
                    create
                  ) : filtering && !batch ? (
                    <Button onClick={clear}>Clear filters</Button>
                  ) : undefined
                }
              >
                {empty ? "No labels yet." : "No matching labels."}
              </Empty>
            ) : (
              <RowList
                label="Labels"
                cells={{
                  lead:
                    grind && data.labels.some((label) => label.player_number),
                  badge: data.labels.some((label) => label.revoked_at),
                  last: true,
                }}
              >
                {data.labels.map((label) => {
                  const number = label.player_number;
                  const who =
                    label.player_name ||
                    (label.revoked_at ? label.label : "Unassigned");
                  const code = <code className="label-code">{label.code}</code>;
                  return (
                    <ListRow
                      key={label.code}
                      className="list-row--wrap"
                      tour={first === label ? "grind-code" : undefined}
                      lead={number && <JerseyDisc number={number} size={32} />}
                      name={grind ? who : code}
                      meta={
                        grind ? (
                          <span className="grind-label-meta">
                            {code}
                            {label.label !== who && <span>{label.label}</span>}
                          </span>
                        ) : (
                          [
                            label.label,
                            label.player_name ||
                              (!label.profile_id &&
                                !label.revoked_at &&
                                "Unassigned"),
                            number && `#${number}`,
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        )
                      }
                      open={
                        label.revoked_at ? undefined : (
                          <Link
                            to={path}
                            aria-haspopup="dialog"
                            aria-label={
                              grind
                                ? [who, number && `#${number}`, label.code]
                                    .filter(Boolean)
                                    .join(", ")
                                : undefined
                            }
                            search={labelSearch({ code: label.code })}
                            state={{ labelFromList: true }}
                            resetScroll={false}
                          />
                        )
                      }
                      badge={
                        label.revoked_at ? (
                          <StatusBadge status="revoked" />
                        ) : undefined
                      }
                    />
                  );
                })}
              </RowList>
            )}
          </List>
          {!reading && !batch && (offset > 0 || offset + 100 < data.total) && (
            <div className="actions pagination">
              {offset > 0 && (
                <Link
                  className="button button--secondary"
                  to={path}
                  search={labelSearch({
                    offset: String(Math.max(0, offset - 100)),
                  })}
                >
                  Previous
                </Link>
              )}
              {data.labels.length > 0 && (
                <span>
                  {data.labels.length > 1 && `${offset + 1}–`}
                  {offset + data.labels.length} of {data.total}
                </span>
              )}
              {offset + 100 < data.total && (
                <Link
                  className="button button--secondary"
                  to={path}
                  search={labelSearch({ offset: String(offset + 100) })}
                >
                  Next
                </Link>
              )}
            </div>
          )}
        </section>
        {batches && (
          <section aria-label="Recent batches" className="stack grind-batches">
            <h2>Recent batches</h2>
            <Panel>
              <RowList label="Recent batches" cells={{ last: true }}>
                {recent.map((item) => (
                  <ListRow
                    key={item.batch_id}
                    name={batchDate(item.created_at, data.timeZone)}
                    meta={plural(item.count, "label")}
                    open={
                      <button
                        type="button"
                        aria-pressed={batch === item.batch_id}
                        onClick={() =>
                          filter({
                            batch:
                              batch === item.batch_id
                                ? undefined
                                : item.batch_id,
                          })
                        }
                      />
                    }
                  />
                ))}
              </RowList>
            </Panel>
          </section>
        )}
      </div>
      {creating && (
        <Modal
          title={grind ? "New batch" : "Create label batch"}
          onClose={() => show()}
          busy={write.isPending}
          footer={
            <>
              {!grind && (
                <Button
                  variant="quiet"
                  disabled={write.isPending}
                  onClick={() => show()}
                >
                  Cancel
                </Button>
              )}
              <Button
                type="submit"
                form="batch-form"
                variant="primary"
                disabled={write.isPending}
              >
                {grind ? "Create labels" : "Create batch"}
              </Button>
            </>
          }
        >
          <Form
            id="batch-form"
            className="stack"
            onSubmit={(e) => void createBatch(e)}
          >
            <Field label="Labels" suffix="of 200">
              <input
                type="number"
                inputMode="numeric"
                name="count"
                min="1"
                max="200"
                defaultValue="50"
                required
              />
            </Field>
            {write.error && <Notice tone="error">{write.error.message}</Notice>}
          </Form>
        </Modal>
      )}
      {code && (
        <LabelWorkspace
          key={code}
          guild={guild}
          code={code}
          initialPlayer={initialPlayer}
          grind={grind}
          onClose={() => {
            if (router.history.location.state.key !== location.state.key)
              return;
            if (location.state.labelFromList) router.history.back();
            else
              void navigate({
                to: path,
                search: labelSearch({ code: undefined, id: undefined }),
                replace: true,
              });
          }}
        />
      )}
      {sheet.sheet}
    </>
  );
}
