import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { Download, Plus, Printer } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  type LabelHeight,
  type LabelVariant,
  labelSize,
  labelSvg,
} from "../src/labels";
import type { Profile } from "../src/profiles";
import {
  endpoint,
  get,
  type LabelDetails,
  type LabelInventory,
  labelQuery,
  profileQuery,
  request,
  workspaceKey,
} from "./client";
import { download, QueryContent } from "./dashboard";
import { FilterBar, ListRow, PageActions, RowList } from "./list";
import { Identity, PlayerPicker } from "./player";
import { grindPaths, isGrindPath } from "./routes";
import { RowMenu, RowMenuItem } from "./row-menu";
import { WorkStyles } from "./sharpening";
import { imageData } from "./teams";
import {
  Button,
  ConfirmDialog,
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
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

type Sticker = {
  key: string;
  code: string;
  source: string;
  width: number;
  height: number;
};
function batchDate(ms: number, timeZone?: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(ms);
}

function usePrint(active = true) {
  const host = useRef<HTMLDivElement>(null);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const clear = () => setStickers([]);
    if (!active) {
      clear();
      return;
    }
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, [active]);
  async function print(build: () => Promise<Sticker[]>) {
    const sheet = host.current;
    if (!sheet) return;
    setPrinting(true);
    setError("");
    try {
      const next = await build();
      if (sheet !== host.current) return;
      flushSync(() => setStickers(next));
      await Promise.all(
        Array.from(sheet.querySelectorAll("img"), (img) => img.decode()),
      );
      if (sheet === host.current) window.print();
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Unable to print labels.",
      );
    } finally {
      setPrinting(false);
    }
  }
  return {
    print,
    printing,
    error,
    sheet:
      active &&
      createPortal(
        <div className="print-sheet" ref={host}>
          {stickers.map(({ key, code, source, width, height }) => (
            <img
              key={key}
              alt={`Skate label ${code}`}
              src={source}
              style={{ width: `${width}mm`, height: `${height}mm` }}
            />
          ))}
        </div>,
        document.body,
      ),
  };
}

export function Labels() {
  const { guild } = useWorkspace();
  const { batch } = useSearch({ strict: false });
  return <LabelInventoryPage key={`${guild}:${batch ?? ""}`} guild={guild} />;
}

function LabelInventoryPage({ guild }: { guild: string }) {
  const search = useSearch({ strict: false });
  const values = {
    q: search.q,
    state: search.state,
    batch: search.batch,
    offset: search.offset,
  };
  const target = useQuery({
    ...profileQuery(guild, search.id),
    enabled: Boolean(search.id),
  });
  const initialPlayer = search.id ? target.data?.profile : undefined;
  const code = search.code || initialPlayer?.codes[0]?.code;
  const inventory = useQuery({
    queryKey: [...workspaceKey(guild), "labels", values],
    queryFn: ({ signal }) =>
      get<LabelInventory>("/api/labels", { guild, values, signal }),
    placeholderData: keepPreviousData,
  });
  return (
    <QueryContent query={inventory}>
      {(data) => (
        <LabelList
          data={data}
          pending={inventory.isPlaceholderData}
          initialPlayer={initialPlayer}
          code={code}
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
  const path = useLocation({
    select: (l) =>
      isGrindPath(l.pathname) ? grindPaths.labels : ("/labels" as const),
  });
  const write = useWrite(guild, data.csrf, true);
  const sheet = usePrint(!code);
  const [creating, setCreating] = useState(false);
  const offset = Number(search.offset) || 0;
  const batch = search.batch;
  const labelSearch = (values: Record<string, string | undefined>) =>
    scopedSearch(search, guild, {
      q: search.q,
      state: search.state,
      batch,
      offset: search.offset,
      ...values,
    });
  const [needle, setNeedle] = useState(search.q ?? "");
  const filtering = Boolean(search.q || search.state || batch);
  function filter(values: Record<string, string | undefined>) {
    void navigate({
      to: path,
      search: labelSearch({ offset: undefined, ...values }),
      replace: true,
    });
  }
  // Search as the person types: the address follows once they pause.
  const pushed = useRef(search.q || undefined);
  // The address changed from outside (Back, a link): follow it.
  useEffect(() => {
    if ((search.q || undefined) === pushed.current) return;
    pushed.current = search.q || undefined;
    setNeedle(search.q ?? "");
  }, [search.q]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filter is rebuilt each render; only the typed text and the address matter.
  useEffect(() => {
    const next = needle.trim() || undefined;
    if (next === (search.q || undefined)) return;
    const timer = setTimeout(() => {
      pushed.current = next;
      filter({ q: next });
    }, 250);
    return () => clearTimeout(timer);
  }, [needle, search.q]);
  async function createBatch(event: FormEvent<HTMLFormElement>) {
    const fields = formData(event);
    try {
      const result = await write.mutateAsync({
        action: "label-create",
        count: Number(fields.get("count")),
      });
      await navigate({
        to: path,
        search: scopedSearch(search, guild, { batch: result.batchId }),
      });
      setCreating(false);
      toast("Label batch created.");
    } catch {}
  }
  async function printBatch() {
    if (!batch) return;
    await sheet.print(async () => {
      // Print a fresh complete batch, independent of the visible search or status.
      const inventory = await get<LabelInventory>("/api/labels", {
        guild,
        values: { batch },
      });
      const batchLabels = inventory.labels.filter(
        (label) => label.batch_id === batch && !label.revoked_at,
      );
      if (!batchLabels.length)
        throw new Error("No active labels in this batch.");
      const [width, height] = labelSize("compact");
      return batchLabels.map((label) => ({
        key: label.code,
        code: label.code,
        width,
        height,
        source: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(labelSvg(null, label.code, "compact", undefined, undefined, 1.25, label.label, "light"))}`,
      }));
    });
  }
  return (
    <>
      <WorkStyles />
      <PageHeading title="Labels">
        <PageActions
          primary={
            <Button
              variant="primary"
              onClick={() => {
                write.reset();
                setCreating(true);
              }}
            >
              <Plus size={17} aria-hidden /> Create batch
            </Button>
          }
        >
          <RowMenuItem
            disabled={!batch || sheet.printing}
            onClick={() => void printBatch()}
          >
            Print batch
          </RowMenuItem>
        </PageActions>
      </PageHeading>
      {sheet.error && <Notice tone="error">{sheet.error}</Notice>}
      <FilterBar
        search={{
          placeholder: "Search code or player",
          value: needle,
          onChange: setNeedle,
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
            options: data.batches.map((value) => ({
              value: value.batch_id,
              label: `${value.count} · ${batchDate(value.created_at, data.timeZone)}`,
            })),
          },
        ]}
      />
      <Panel className="labels">
        {initialPlayer && <Identity profile={initialPlayer} />}
        {pending ? (
          <Pending />
        ) : data.labels.length === 0 ? (
          <Empty
            action={
              filtering ? (
                <Button
                  onClick={() => {
                    setNeedle("");
                    filter({
                      q: undefined,
                      state: undefined,
                      batch: undefined,
                    });
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {filtering ? "No matching labels." : "No labels yet."}
          </Empty>
        ) : (
          <RowList label="Labels" cells={{ badge: true, last: true }}>
            {data.labels.map((label) => (
              <ListRow
                key={label.code}
                name={<code className="label-code">{label.code}</code>}
                meta={[
                  label.label,
                  label.player_name ||
                    (!label.profile_id && !label.revoked_at && "Unassigned"),
                  label.player_number && `#${label.player_number}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                open={
                  label.revoked_at ? undefined : (
                    <Link
                      to={path}
                      search={labelSearch({
                        code: label.code,
                        id: initialPlayer?.discord_id,
                      })}
                    />
                  )
                }
                badge={
                  label.revoked_at ? (
                    <StatusBadge status="revoked" />
                  ) : undefined
                }
              />
            ))}
          </RowList>
        )}
        {!pending && !batch && (offset > 0 || offset + 100 < data.total) && (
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
      </Panel>
      {creating && (
        <Modal
          title="Create label batch"
          onClose={() => setCreating(false)}
          busy={write.isPending}
          footer={
            <Button
              type="submit"
              form="batch-form"
              variant="primary"
              disabled={write.isPending}
            >
              Create batch
            </Button>
          }
        >
          <Form
            id="batch-form"
            className="stack"
            onSubmit={(e) => void createBatch(e)}
          >
            <Field label="Labels">
              <input
                type="number"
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
          onClose={() =>
            void navigate({
              to: path,
              search: labelSearch({ code: undefined, id: undefined }),
            })
          }
        />
      )}
      {sheet.sheet}
    </>
  );
}

function LabelWorkspace({
  guild,
  code,
  initialPlayer,
  onClose,
}: {
  guild: string;
  code: string;
  initialPlayer?: Profile;
  onClose: () => void;
}) {
  const label = useQuery(labelQuery(guild, code));
  if (label.data)
    return (
      <LabelEditor
        data={label.data}
        initialPlayer={initialPlayer}
        onClose={onClose}
      />
    );
  return (
    <Modal title={`Label ${code}`} onClose={onClose}>
      {label.isError ? (
        <Failure error={label.error} retry={() => void label.refetch()} />
      ) : (
        <Pending />
      )}
    </Modal>
  );
}

function LabelEditor({
  data,
  initialPlayer,
  onClose,
}: {
  data: LabelDetails;
  initialPlayer?: Profile;
  onClose: () => void;
}) {
  const { guildId, csrf, label, profile } = data;
  const [player, setPlayer] = useState(profile || initialPlayer);
  const [name, setName] = useState(label.label);
  const [variant, setVariant] = useState<LabelVariant>("compact");
  const [size, setSize] = useState<LabelHeight>(1.25);
  const [copies, setCopies] = useState("1");
  const [copiesError, setCopiesError] = useState("");
  const [revoke, setRevoke] = useState(false);
  const write = useWrite(guildId, csrf, true);
  const sheet = usePrint();
  const [downloadError, setDownloadError] = useState("");
  const active =
    (variant === "team" && !profile?.team?.logo_emoji_id) ||
    (variant === "player" && !profile?.registered_at)
      ? "compact"
      : variant;
  const url = (theme?: "light") =>
    endpoint("/api/profile-label", guildId, {
      code: label.code,
      variant: active,
      size,
      theme,
    });
  const preview = useQuery({
    queryKey: [
      ...workspaceKey(guildId),
      "label-preview",
      label.code,
      active,
      size,
      label.profile_id,
      label.label,
    ],
    queryFn: async ({ signal }) =>
      imageData(await (await request(url(), { signal })).blob()),
    placeholderData: keepPreviousData,
  });
  const busy = write.isPending || sheet.printing;
  const dirty =
    name.trim() !== label.label ||
    (player?.discord_id ?? null) !== label.profile_id;
  const current =
    preview.data &&
    !preview.isPlaceholderData &&
    !preview.isFetching &&
    !preview.error &&
    !dirty &&
    !busy;
  async function assign(event: FormEvent<HTMLFormElement>) {
    const fields = formData(event);
    try {
      await write.mutateAsync({
        action: "label-assign",
        code: label.code,
        profileId: player?.discord_id ?? null,
        label: fields.get("label"),
        expectedProfileId: label.profile_id,
      });
      setName(name.trim());
      toast(player ? "Label assigned." : "Label saved.");
    } catch {}
  }
  async function printOne() {
    const count = Number(copies);
    if (!Number.isInteger(count) || count < 1 || count > 20) {
      setCopiesError("Choose 1 to 20.");
      return;
    }
    setCopiesError("");
    await sheet.print(async () => {
      if (!preview.data) throw new Error("Wait for the label preview.");
      const source = await imageData(
        await (await request(url("light"))).blob(),
      );
      const [width, height] = labelSize(active, size);
      return Array.from({ length: count }, () => ({
        key: crypto.randomUUID(),
        code: label.code,
        source,
        width,
        height,
      }));
    });
  }
  async function downloadOne() {
    try {
      setDownloadError("");
      download(
        await (await request(url())).blob(),
        `sharpen-${label.code}.svg`,
      );
    } catch (error) {
      setDownloadError(
        error instanceof Error
          ? error.message
          : "Unable to download the label.",
      );
    }
  }
  if (revoke)
    return (
      <ConfirmDialog
        title="Revoke label code?"
        tone="danger"
        confirm="Revoke code"
        busy={write.isPending}
        error={write.error}
        onClose={() => {
          write.reset();
          setRevoke(false);
        }}
        onConfirm={async () => {
          try {
            await write.mutateAsync({
              action: "label-revoke",
              code: label.code,
            });
            toast("Label revoked.");
            onClose();
          } catch {}
        }}
      >
        <code className="label-code">{label.code}</code>
      </ConfirmDialog>
    );
  return (
    <Modal
      title={`Label ${label.code}`}
      onClose={onClose}
      busy={busy}
      className="label-editor"
      titleContent={
        <div className="label-actions">
          <h2>
            Label <code className="label-code">{label.code}</code>
          </h2>
          <RowMenu label="Label actions" disabled={busy}>
            <RowMenuItem
              destructive
              onClick={() => {
                write.reset();
                setRevoke(true);
              }}
            >
              Revoke code
            </RowMenuItem>
          </RowMenu>
        </div>
      }
      wide
      footer={
        <>
          <Button disabled={!current} onClick={() => void downloadOne()}>
            <Download size={16} aria-hidden /> Download SVG
          </Button>
          <Button
            variant="primary"
            disabled={!current}
            onClick={() => void printOne()}
          >
            <Printer size={16} aria-hidden /> Print label
          </Button>
        </>
      }
    >
      <div className="label-design">
        <fieldset className="label-assignment" disabled={busy}>
          <div className="field">
            <span className="field-label">Player</span>
            {player ? (
              <div className="record">
                <Identity profile={player} />
                <Button onClick={() => setPlayer(undefined)}>Clear</Button>
              </div>
            ) : (
              <PlayerPicker guild={guildId} title="Player" onPick={setPlayer} />
            )}
          </div>
          <Form className="inline-form" onSubmit={(e) => void assign(e)}>
            <Field label="Name">
              <input
                name="label"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={40}
                required
              />
            </Field>
            <Button type="submit" disabled={!dirty || !name.trim() || busy}>
              Save
            </Button>
          </Form>
          {write.error && <Notice tone="error">{write.error.message}</Notice>}
        </fieldset>
        <div className="label-preview" aria-busy={preview.isFetching}>
          {preview.data && (
            <img
              src={preview.data}
              alt="Skate label preview"
              data-stale={preview.isPlaceholderData || dirty || undefined}
            />
          )}
          {!preview.data && preview.isPending && <Pending />}
          {preview.error && (
            <Notice tone="error">{preview.error.message}</Notice>
          )}
        </div>
        <fieldset className="label-options" disabled={busy}>
          <Field label="Design">
            <select
              value={active}
              onChange={(e) => setVariant(e.target.value as LabelVariant)}
            >
              <option value="compact">QR</option>
              <option value="player" disabled={!profile?.registered_at}>
                Player
              </option>
              <option
                value="team"
                disabled={
                  !profile?.registered_at || !profile?.team?.logo_emoji_id
                }
              >
                Team logo
              </option>
            </select>
          </Field>
          <Field label="Height">
            <select
              value={size}
              onChange={(e) => setSize(Number(e.target.value) as LabelHeight)}
            >
              <option value="1">1″</option>
              <option value="1.25">1¼″</option>
              <option value="1.5">1½″</option>
            </select>
          </Field>
          <Field label="Copies" error={copiesError}>
            <input
              type="number"
              min="1"
              max="20"
              value={copies}
              onChange={(e) => {
                setCopies(e.target.value);
                setCopiesError("");
              }}
            />
          </Field>
        </fieldset>
        {(downloadError || sheet.error) && (
          <Notice tone="error">{downloadError || sheet.error}</Notice>
        )}
      </div>
      {sheet.sheet}
    </Modal>
  );
}
