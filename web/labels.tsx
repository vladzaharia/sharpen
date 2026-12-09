import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Download, Plus, Printer, Search } from "lucide-react";
import { type FormEvent, useState } from "react";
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
import { Identity, PlayerPicker } from "./player";
import { imageData } from "./teams";
import {
  Badge,
  Button,
  Empty,
  Field,
  formData,
  Modal,
  Notice,
  Options,
  PageHeading,
  Panel,
  Pending,
  when,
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
function usePrint() {
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState("");
  async function print(build: () => Promise<Sticker[]>) {
    setPrinting(true);
    setError("");
    try {
      const next = await build();
      flushSync(() => setStickers(next));
      await Promise.all(
        Array.from(
          document.querySelectorAll<HTMLImageElement>(".print-sheet img"),
        ).map((img) => img.decode()),
      );
      window.print();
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
    sheet: createPortal(
      <div className="print-sheet">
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
  });
  return (
    <QueryContent query={inventory}>
      {(data) => (
        <LabelList data={data} initialPlayer={initialPlayer} code={code} />
      )}
    </QueryContent>
  );
}

function LabelList({
  data,
  initialPlayer,
  code,
}: {
  data: LabelInventory;
  initialPlayer?: Profile;
  code?: string;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const write = useWrite(guild, data.csrf, true);
  const sheet = usePrint();
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const offset = Number(search.offset) || 0;
  const batch = search.batch;
  const batchLabels = batch
    ? data.labels.filter((label) => !label.revoked_at)
    : [];
  const labelSearch = (values: Record<string, string | undefined>) =>
    scopedSearch(search, guild, {
      q: search.q,
      state: search.state,
      batch,
      offset: search.offset,
      ...values,
    });
  function filter(event: FormEvent<HTMLFormElement>) {
    const values = formData(event);
    void navigate({
      to: "/labels",
      search: labelSearch({
        q: String(values.get("q") || "") || undefined,
        state: String(values.get("state") || "") || undefined,
        batch: String(values.get("batch") || "") || undefined,
        offset: undefined,
      }),
    });
  }
  async function createBatch(event: FormEvent<HTMLFormElement>) {
    const fields = formData(event);
    try {
      const result = await write.mutateAsync({
        action: "label-create",
        count: Number(fields.get("count")),
      });
      await navigate({
        to: "/labels",
        search: scopedSearch(search, guild, { batch: result.batchId }),
      });
      setCreating(false);
      setNotice("Label batch created.");
    } catch {}
  }
  async function printBatch() {
    await sheet.print(async () => {
      const [width, height] = labelSize("compact");
      return batchLabels.map((label) => ({
        key: label.code,
        code: label.code,
        width,
        height,
        source: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(labelSvg(null, label.code, "compact", undefined, undefined, 1.25, label.label))}`,
      }));
    });
  }
  return (
    <>
      <PageHeading title="Labels">
        <Button
          onClick={() => void printBatch()}
          disabled={!batchLabels.length || sheet.printing}
        >
          <Printer size={17} aria-hidden /> Print batch
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            write.reset();
            setCreating(true);
          }}
        >
          <Plus size={17} aria-hidden /> Create batch
        </Button>
      </PageHeading>
      {notice && <Notice tone="success">{notice}</Notice>}
      {sheet.error && <Notice tone="error">{sheet.error}</Notice>}
      {initialPlayer && (
        <Panel>
          <Identity profile={initialPlayer} />
        </Panel>
      )}
      <Panel>
        <search>
          <form
            className="label-filters"
            key={JSON.stringify([search.q, search.state, batch])}
            onSubmit={filter}
          >
            <Field label="Find labels">
              <input
                type="search"
                name="q"
                placeholder="Code or player"
                defaultValue={search.q}
              />
            </Field>
            <Field label="Status">
              <Options
                name="state"
                empty="All labels"
                options={[
                  { id: "unassigned", name: "Unassigned" },
                  { id: "assigned", name: "Assigned" },
                  { id: "revoked", name: "Revoked" },
                ]}
                defaultValue={search.state || ""}
              />
            </Field>
            <Field label="Batch">
              <Options
                name="batch"
                empty="All batches"
                options={data.batches.map((value) => ({
                  id: value.batch_id,
                  name: `${when(value.created_at / 1000, data.timeZone)} · ${value.count}`,
                }))}
                defaultValue={batch || ""}
              />
            </Field>
            <Button type="submit">
              <Search size={16} aria-hidden /> Find
            </Button>
          </form>
        </search>
      </Panel>
      <Panel title="Label inventory">
        {!data.labels.length && <Empty>No matching labels.</Empty>}
        <ul className="label-inventory">
          {data.labels.map((label) => (
            <li key={label.code}>
              <span className="record-label">
                <code>{label.code}</code>
                <span>{label.label}</span>
              </span>
              <Badge
                tone={
                  label.revoked_at
                    ? "error"
                    : label.profile_id
                      ? "success"
                      : "neutral"
                }
              >
                {label.revoked_at
                  ? "Revoked"
                  : label.profile_id
                    ? "Assigned"
                    : "Unassigned"}
              </Badge>
              {!label.revoked_at && (
                <Link
                  className="button button--secondary"
                  to="/labels"
                  search={labelSearch({
                    code: label.code,
                    id: initialPlayer?.discord_id,
                  })}
                >
                  {label.profile_id ? "Open label" : "Assign label"}
                </Link>
              )}
            </li>
          ))}
        </ul>
        {!batch && (
          <div className="actions">
            {offset > 0 && (
              <Link
                className="button button--secondary"
                to="/labels"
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
                to="/labels"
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
        >
          <form className="stack" onSubmit={(e) => void createBatch(e)}>
            <Field label="New labels">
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
            <Button type="submit" variant="primary" disabled={write.isPending}>
              Create batch
            </Button>
          </form>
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
              to: "/labels",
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
  return (
    <QueryContent query={label}>
      {(data) => (
        <LabelEditor
          data={data}
          initialPlayer={initialPlayer}
          onClose={onClose}
        />
      )}
    </QueryContent>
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
  const [status, setStatus] = useState("");
  const [variant, setVariant] = useState<LabelVariant>("compact");
  const [size, setSize] = useState<LabelHeight>(1.25);
  const [copies, setCopies] = useState(1);
  const [revoke, setRevoke] = useState(false);
  const write = useWrite(guildId, csrf, true);
  const sheet = usePrint();
  const [downloadError, setDownloadError] = useState("");
  const active =
    (variant === "team" && !profile?.team?.logo_emoji_id) ||
    (variant === "player" && !profile?.registered_at)
      ? "compact"
      : variant;
  const url = () =>
    endpoint("/api/profile-label", guildId, {
      code: label.code,
      variant: active,
      size,
    });
  const preview = useQuery({
    queryKey: [
      ...workspaceKey(guildId),
      "label-preview",
      label.code,
      active,
      size,
      label.profile_id,
    ],
    queryFn: async ({ signal }) =>
      imageData(await (await request(url(), { signal })).blob()),
  });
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
      setStatus(player ? "Label assigned." : "Label unassigned.");
    } catch {}
  }
  async function printOne() {
    await sheet.print(async () => {
      if (!Number.isInteger(copies) || copies < 1 || copies > 20)
        throw new Error("Choose 1–20 copies.");
      const source = preview.data;
      if (!source) throw new Error("Wait for the label preview.");
      const [width, height] = labelSize(active, size);
      return Array.from({ length: copies }, () => ({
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
  return (
    <Modal
      title={`Label ${label.code}`}
      onClose={onClose}
      busy={write.isPending || sheet.printing}
      wide
    >
      <div className="stack">
        {status && <Notice tone="success">{status}</Notice>}
        {!player && <PlayerPicker guild={guildId} onPick={setPlayer} />}
        <form className="stack" onSubmit={(e) => void assign(e)}>
          {player ? (
            <div className="record">
              <Identity profile={player} />
              <Button onClick={() => setPlayer(undefined)}>Clear</Button>
            </div>
          ) : (
            <Empty>Unassigned</Empty>
          )}
          <div className="inline-form">
            <Field label="Skate">
              <input
                name="label"
                defaultValue={label.label}
                maxLength={40}
                required
              />
            </Field>
            <Button type="submit" disabled={write.isPending}>
              {player ? "Assign label" : "Save unassigned"}
            </Button>
          </div>
          {write.error && <Notice tone="error">{write.error.message}</Notice>}
        </form>
        <div className="label-preview">
          {preview.isPending && <Pending />}
          {preview.data && (
            <img
              src={preview.data}
              alt="Skate label preview"
              width={active === "compact" ? "250" : "420"}
            />
          )}
          {preview.error && (
            <Notice tone="error">{preview.error.message}</Notice>
          )}
        </div>
        <div className="form-grid">
          <Field label="Design">
            <select
              value={active}
              onChange={(e) => setVariant(e.target.value as LabelVariant)}
            >
              <option value="compact">QR</option>
              <option value="player" disabled={!profile?.registered_at}>
                Name / number
              </option>
              <option
                value="team"
                disabled={
                  !profile?.registered_at || !profile?.team?.logo_emoji_id
                }
              >
                Team / name / number
              </option>
            </select>
          </Field>
          <Field label="Label height">
            <select
              value={size}
              onChange={(e) => setSize(Number(e.target.value) as LabelHeight)}
            >
              <option value="1">1″</option>
              <option value="1.25">1¼″</option>
              <option value="1.5">1½″</option>
            </select>
          </Field>
          <Field label="Copies">
            <input
              type="number"
              min="1"
              max="20"
              value={copies}
              onChange={(e) => setCopies(Number(e.target.value))}
            />
          </Field>
        </div>
        {(downloadError || sheet.error) && (
          <Notice tone="error">{downloadError || sheet.error}</Notice>
        )}
        <div className="actions">
          <Button
            variant="primary"
            disabled={!preview.data || sheet.printing}
            onClick={() => void printOne()}
          >
            <Printer size={16} aria-hidden /> Print label
          </Button>
          <Button disabled={!preview.data} onClick={() => void downloadOne()}>
            <Download size={16} aria-hidden /> Download SVG
          </Button>
          <Button
            variant="danger"
            disabled={write.isPending}
            onClick={() => {
              write.reset();
              setRevoke(true);
            }}
          >
            Revoke code
          </Button>
        </div>
      </div>
      {revoke && (
        <Modal
          title="Revoke label code?"
          onClose={() => setRevoke(false)}
          busy={write.isPending}
        >
          <code>{label.code}</code>
          {write.error && <Notice tone="error">{write.error.message}</Notice>}
          <Button
            variant="danger"
            disabled={write.isPending}
            onClick={async () => {
              try {
                await write.mutateAsync({
                  action: "label-revoke",
                  code: label.code,
                });
                onClose();
              } catch {}
            }}
          >
            Revoke code
          </Button>
        </Modal>
      )}
      {sheet.sheet}
    </Modal>
  );
}
