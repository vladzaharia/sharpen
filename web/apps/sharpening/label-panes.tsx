import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Check,
  CircleMinus,
  Copy,
  Download,
  Ellipsis,
  Printer,
  TriangleAlert,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useDeferredValue,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Button,
  ConfirmDialog,
  IconButton,
  Menu,
  MenuItem,
  SearchField,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Plate } from "../../../packages/ui/src/plate";
import { Slab } from "../../../packages/ui/src/slab";
import { wearOf } from "../../../packages/ui/src/wear";
import { counted } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { publicUrl } from "../../../src/hosts";
import {
  type LabelHeight,
  type LabelVariant,
  labelSize,
} from "../../../src/labels";
import type { Profile } from "../../../src/profiles";
import {
  ApiError,
  directoryQuery,
  get,
  type LabelDetails,
  type LabelInventory,
  labelQuery,
  workspaceKey,
} from "../../client";
import { download } from "../../dashboard";
import { accessRefused } from "../../query-client";
import { FrameContext } from "../../shell/frame";
import { useWrite } from "../../use-write";
import { imageData } from "../office/team-logo";
import {
  type Batch,
  columns,
  type LabelState,
  LETTER,
  pages,
} from "./label-list";
import {
  batchSticker,
  drawnSticker,
  stickerImage,
  usePrint,
} from "./label-paper";
import { day } from "./ring-panes";
import { Count, Pane, Refusal, whole, wornWords } from "./stock-parts";

const LIMIT = 200;
const COPIES = 20;

/** What a batch is called: its day, and the time if two were made that day. */
export function batchName(batch: Batch, all: Batch[], zone: string) {
  const date = day(batch.created_at, zone);
  return all.some(
    (other) => other !== batch && day(other.created_at, zone) === date,
  )
    ? `${date}, ${clock(batch.created_at / 1000, zone)}`
    : date;
}

/** A batch as a small paper of labels: in use, revoked, free. */
export function Paper({
  count,
  cells,
  made,
  across = columns(count),
}: {
  count: number;
  cells?: (LabelState | "blank")[];
  made?: boolean;
  across?: number;
}) {
  return (
    <span
      className="grind-labels-page__paper"
      data-paint="snow"
      data-few={count <= 12 || undefined}
      data-many={count > 60 || undefined}
      data-made={made || undefined}
      style={{ "--cols": across } as CSSProperties}
      aria-hidden="true"
    >
      {Array.from({ length: count }, (_, index) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: a cell is its place
          key={index}
          data-is={cells?.[index]}
          style={{ "--i": index } as CSSProperties}
        />
      ))}
    </span>
  );
}

export function NewBatch({
  ready,
  busy,
  error,
  onClose,
  onCreate,
}: {
  ready: boolean;
  busy: boolean;
  error: Error | null;
  onClose: () => void;
  onCreate: (count: number) => void;
}) {
  const [value, setValue] = useState("50");
  const form = useId();
  const good = whole(value, 1, LIMIT);
  const count = Math.min(LIMIT, Math.max(1, Number(value) || 1));
  return (
    <Pane
      title="Add batch"
      busy={busy}
      onClose={onClose}
      footer={
        <div className="grind-labels-page__foot">
          {error && <Refusal error={error} />}
          <Button
            className="grind-rings-page__save"
            variant="primary"
            size="big"
            type="submit"
            form={form}
            disabled={!ready || !good || busy}
          >
            {error ? "Try again" : "Create batch"}
          </Button>
        </div>
      }
    >
      <form
        id={form}
        className="grind-labels-page__new"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && good && !busy) onCreate(count);
        }}
      >
        <Count
          label="Labels"
          value={value}
          onChange={setValue}
          min={1}
          max={LIMIT}
          by={10}
          after={`of ${LIMIT}`}
          disabled={busy}
        />
        <Paper
          count={count}
          across={20}
          cells={Array.from({ length: count }, () => "blank")}
        />
        <p className="grind-labels-page__line" data-off={!good || undefined}>
          <span>{counted(count, "label")}</span>
          <span>{counted(pages(count), "page")} to print</span>
        </p>
      </form>
    </Pane>
  );
}

export function AllBatches({
  batches,
  zone,
  chosen,
  onClose,
  onPick,
}: {
  batches: Batch[];
  zone: string;
  chosen?: string;
  onClose: () => void;
  onPick: (batch: string) => void;
}) {
  return (
    <Pane title="All batches" onClose={onClose}>
      <ul className="grind-labels-page__rows">
        {batches.map((batch) => (
          <li key={batch.batch_id} data-wear={wearOf(batch.batch_id)}>
            <button
              type="button"
              aria-pressed={batch.batch_id === chosen}
              onClick={() => onPick(batch.batch_id)}
            >
              <strong>
                {day(batch.created_at, zone)},{" "}
                {clock(batch.created_at / 1000, zone)}
              </strong>
              <span>{counted(batch.count, "label")}</span>
              {batch.batch_id === chosen && <Check size={20} aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
    </Pane>
  );
}

/** A batch before it is printed: the letters as they leave the printer. */
export function PrintBatch({
  guild,
  batch,
  name,
  busy,
  onClose,
  onPrint,
}: {
  guild: string;
  batch: string;
  name?: string;
  busy: boolean;
  onClose: () => void;
  onPrint: () => void;
}) {
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "labels", { batch }],
    queryFn: ({ signal }) =>
      get<LabelInventory>("/api/labels", { guild, values: { batch }, signal }),
  });
  const own = query.data?.labels.filter((label) => label.batch_id === batch);
  const active = own?.filter((label) => !label.revoked_at) ?? [];
  const off = own ? own.length - active.length : 0;
  const count = pages(active.length);
  const per = LETTER.across * LETTER.down;
  return (
    <Pane
      title="Print batch"
      busy={busy}
      onClose={onClose}
      footer={
        <Button
          className="grind-rings-page__save"
          variant="primary"
          size="big"
          disabled={busy || !active.length}
          onClick={onPrint}
        >
          <Printer size={20} aria-hidden /> Print
        </Button>
      }
    >
      {own ? (
        <>
          <p className="grind-labels-page__line">
            <strong>{name}</strong>
            <span>
              {counted(active.length, "label")}, {counted(count, "page")}
            </span>
          </p>
          {active.length > 0 ? (
            <div className="grind-labels-page__letters">
              {Array.from({ length: Math.min(count, 2) }, (_, page) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: a page is its place
                  key={page}
                  data-paint="snow"
                  role="img"
                  aria-label={`Page ${page + 1} of ${count}`}
                >
                  {active.slice(page * per, (page + 1) * per).map((label) => {
                    const { key, source } = batchSticker(label);
                    return <img key={key} src={source} alt="" />;
                  })}
                </div>
              ))}
            </div>
          ) : (
            <Trouble>No active labels in this batch.</Trouble>
          )}
          {off > 0 && active.length > 0 && (
            <p className="grind-labels-page__left">
              {off} revoked {off === 1 ? "one is" : "ones are"} left out.
            </p>
          )}
        </>
      ) : query.isError ? (
        <Trouble
          action={
            <Button variant="quiet" onClick={() => void query.refetch()}>
              Try again
            </Button>
          }
        >
          Couldn’t load labels
        </Trouble>
      ) : (
        <Waiting />
      )}
    </Pane>
  );
}

const Waiting = () => (
  <div className="grind-rings-page__ghosts" role="status" aria-label="Loading">
    {[62, 44, 56].map((width) => (
      <i key={width} style={{ "--w": `${width}%` } as CSSProperties} />
    ))}
  </div>
);

/** The slanted strip across a pane that says what went wrong. */
function Trouble({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="grind-rings-page__unread" role="alert">
      <TriangleAlert size={22} aria-hidden />
      <strong>{children}</strong>
      {action}
    </div>
  );
}

type PaneProps = {
  zone: string;
  initialPlayer?: Profile;
  onClose: () => void;
};

export function LabelPane({
  guild,
  code,
  ...props
}: PaneProps & { guild: string; code: string }) {
  const label = useQuery({
    ...labelQuery(guild, code),
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    retry: false,
  });
  const [version, setVersion] = useState(0);
  const details = label.data;
  const invalid =
    details &&
    (details.guildId !== guild ||
      details.label.code !== code ||
      (details.profile?.discord_id ?? null) !== details.label.profile_id ||
      !details.revision);
  if (!label.isFetchedAfterMount || !details || invalid)
    return label.isFetching ? (
      <Pane title="Label" onClose={props.onClose}>
        <Mat waiting>
          <i className="grind-labels-page__ghost" data-paint="steel" />
        </Mat>
        <Waiting />
      </Pane>
    ) : (
      <Unopened
        code={code}
        lost={accessRefused(label.error)}
        retry={() => void label.refetch()}
        onClose={props.onClose}
      />
    );
  return (
    <LabelEditor
      key={version}
      {...props}
      data={details}
      error={label.error}
      pending={label.isFetching}
      reload={async (reset) => {
        const latest = await label.refetch({ cancelRefetch: false });
        if (!latest.isSuccess) return;
        if (reset) setVersion((value) => value + 1);
        return latest.data;
      }}
    />
  );
}

function Unopened({
  code,
  lost,
  retry,
  onClose,
}: {
  code: string;
  lost: boolean;
  retry: () => void;
  onClose: () => void;
}) {
  return (
    <Pane title="Label" onClose={onClose}>
      <p className="grind-labels-page__code">
        <code>{code}</code>
      </p>
      <Trouble>
        {lost
          ? "You can’t change labels here any more."
          : "Couldn’t open this label."}
      </Trouble>
      {lost ? (
        <a
          className={`${buttonClass({ variant: "secondary" })} grind-rings-page__save`}
          href={publicUrl("/apps", window.location.origin)}
        >
          My apps
        </a>
      ) : (
        <Button className="grind-rings-page__save" onClick={retry}>
          Try again
        </Button>
      )}
    </Pane>
  );
}

/** Half inches both ways. The picture runs on past its own four inches. */
const halves = Array.from({ length: 12 }, (_, index) => index / 2 - 0.5);

function Cloth() {
  return (
    <svg
      className="grind-labels-page__cloth"
      viewBox="0 0 4 1"
      aria-hidden="true"
    >
      <path d="M-2-1H7V6H-2Z" fill="#14363b" />
      <path
        d={halves.map((at) => `M${at}-1V6M-2 ${at + 0.7}H7`).join("")}
        fill="none"
        stroke="#245056"
        strokeOpacity={0.6}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const quarters = Array.from({ length: 20 }, (_, index) => index / 4);

/** The marks of the rule: a long one each inch, a short one each quarter. */
function Inches() {
  return (
    <svg viewBox="0 0 4 0.24" aria-hidden="true">
      <path
        d={quarters.map((at) => `M${at} 0V${at % 1 ? 0.08 : 0.24}`).join("")}
        fill="none"
        stroke="#d7e6e8"
        strokeWidth={1.25}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** A word too long for the heading at full size. It may break at a hyphen. */
const wordOf = (title: string) => {
  const longest = Math.max(...title.split(/[\s-]+/).map((word) => word.length));
  if (longest > 15) return "longer";
  if (longest > 11) return "long";
};

/** The cutting mat with an inch rule: what lies on it is drawn to one scale. */
function Mat({
  waiting,
  head,
  children,
}: {
  waiting?: boolean;
  /** The pane's title, which the style sizes by its longest word. */
  head?: string;
  children: ReactNode;
}) {
  return (
    <div className="grind-labels-page__mat" data-word={head && wordOf(head)}>
      <div data-waiting={waiting || undefined}>
        <Cloth />
        {children}
        <ol aria-hidden="true" data-paint="steel">
          <Inches />
          <li />
          <li>1″</li>
          <li>2″</li>
          <li>3″</li>
          <li>4″</li>
        </ol>
      </div>
    </div>
  );
}

const nameOf = (profile: Profile) => profile.name;

function Person({ profile }: { profile: Profile }) {
  const { number } = profile.person;
  return (
    <Plate
      number={number}
      name={profile.name}
      label={number ? wornWords(number) : undefined}
    />
  );
}

/** People shown before anything is typed. */
const SHOWN = 5;

function Picker({
  guild,
  onPick,
}: {
  guild: string;
  onPick: (profile: Profile) => void;
}) {
  const [input, setInput] = useState("");
  const box = useRef<HTMLElement>(null);
  const q = useDeferredValue(input.trim());
  const search = useQuery({
    ...directoryQuery(guild, q),
    placeholderData: keepPreviousData,
  });
  const list = search.data?.profiles ?? [];
  function keys(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      const only = list.length === 1 ? list[0] : undefined;
      if (
        only &&
        q &&
        q === input.trim() &&
        !search.isPlaceholderData &&
        (search.data?.total ?? 1) === 1
      )
        onPick(only);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const stops = [
      ...(box.current?.querySelectorAll<HTMLElement>("input, li button") ?? []),
    ];
    const now = stops.indexOf(document.activeElement as HTMLElement);
    if (now < 0 || stops.length < 2) return;
    event.preventDefault();
    stops[
      (now + (event.key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length
    ]?.focus();
  }
  return (
    <search ref={box} aria-label="Player" onKeyDown={keys}>
      <SearchField
        label="Player"
        placeholder="Name or number"
        maxLength={100}
        value={input}
        onChange={(event) => setInput(event.currentTarget.value)}
      />
      {search.isError ? (
        <Trouble
          action={
            <Button variant="quiet" onClick={() => void search.refetch()}>
              Try again
            </Button>
          }
        >
          Couldn’t load players
        </Trouble>
      ) : search.isPending ? (
        <Waiting />
      ) : list.length ? (
        <ul className="grind-labels-page__rows">
          {(q ? list : list.slice(0, SHOWN)).map((profile) => (
            <li key={profile.discord_id} data-wear={wearOf(profile.discord_id)}>
              <button type="button" onClick={() => onPick(profile)}>
                <Person profile={profile} />
                <strong>{nameOf(profile)}</strong>
                <span>{profile.team_name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        q && <p className="grind-labels-page__left">No players match</p>
      )}
    </search>
  );
}

const DESIGNS = [
  ["compact", "QR"],
  ["player", "Player"],
  ["team", "Team logo"],
] as const satisfies [LabelVariant, string][];
const HEIGHTS = [
  ["1", "1″"],
  ["1.25", "1¼″"],
  ["1.5", "1½″"],
] as const;

function LabelEditor({
  data,
  pending,
  error,
  reload,
  zone,
  initialPlayer,
  onClose,
}: PaneProps & {
  data: LabelDetails;
  pending: boolean;
  error: Error | null;
  reload: (reset?: boolean) => Promise<LabelDetails | undefined>;
}) {
  // The values the operator saw stay attached to the draft, even across a
  // background refresh. Only a successful save or explicit review replaces them.
  const [review, setReview] = useState(data);
  const { guildId, label, profile, revision } = review;
  const [player, setPlayer] = useState(profile ?? initialPlayer);
  const [name, setName] = useState(label.label);
  const [variant, setVariant] = useState<LabelVariant>("compact");
  const [size, setSize] = useState<LabelHeight>(1.25);
  const [copies, setCopies] = useState("1");
  const [revoke, setRevoke] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<Error>();
  const [changed, setChanged] = useState(false);
  const form = useId();
  const framed = useContext(FrameContext);
  const line = useRef<HTMLElement>(null);
  const sending = useRef(false);
  const live = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    live.current = new AbortController();
    return () => live.current?.abort();
  }, []);
  const write = useWrite(guildId, data.csrf, true, "always");
  const sheet = usePrint();
  const dirty =
    name.trim() !== label.label ||
    (player?.discord_id ?? null) !== label.profile_id;
  const busy = saving || downloading || sheet.printing;
  const can = {
    compact: true,
    player: Boolean(profile?.registered_at),
    team: Boolean(profile?.registered_at && profile.team?.logo_emoji_id),
  };
  const active = dirty || !can[variant] ? "compact" : variant;
  const stale = changed || (!saving && data.revision !== revision);
  const preview = useQuery({
    queryKey: [
      ...workspaceKey(guildId),
      "label-preview",
      revision,
      active,
      size,
    ],
    queryFn: async ({ signal }) =>
      imageData(await stickerImage(review, active, size, signal, "light")),
    enabled: !dirty && !stale && !error && !pending && !saving && !revoke,
    refetchOnMount: "always",
    retry: false,
  });
  const failures = [preview.error, write.error, downloadError, sheet.error];
  const denied = [error, ...failures].some(accessRefused);
  const rejected = failures.some(
    (failure) => failure instanceof ApiError && failure.status === 412,
  );
  const outdated = stale || rejected;
  const image = !dirty && !preview.isFetching && !preview.error && preview.data;
  const current = Boolean(image) && !busy && !pending && !outdated;
  const undrawn = !dirty && !outdated && preview.error && !preview.isFetching;

  function undo() {
    // Resetting forgets the refusal; the label is still the older one.
    if (rejected) setChanged(true);
    write.reset();
    setName(label.label);
    setPlayer(profile ?? undefined);
  }
  async function save() {
    if (
      !dirty ||
      !name.trim() ||
      sending.current ||
      busy ||
      pending ||
      outdated
    )
      return;
    sending.current = true;
    setSaving(true);
    const profileId = player?.discord_id ?? null;
    try {
      await write.mutateAsync({
        action: "label-assign",
        code: label.code,
        profileId,
        label: name,
        expectedProfileId: label.profile_id,
        expectedLabelRevision: revision,
      });
      if (live.current?.signal.aborted) return;
      const latest = await reload();
      if (live.current?.signal.aborted) return;
      if (
        !latest ||
        latest.label.profile_id !== profileId ||
        latest.label.label !== name.trim()
      ) {
        setChanged(true);
        return;
      }
      setReview(latest);
      setName(latest.label.label);
      setPlayer(latest.profile ?? undefined);
      toast(
        player && profileId !== label.profile_id
          ? "Label assigned."
          : "Label saved.",
        "neutral",
      );
    } catch {
      // useWrite retains transport failures for a safe retry with the same ID.
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }
  async function revokeCode() {
    if (sending.current || pending || outdated) return;
    sending.current = true;
    setSaving(true);
    try {
      await write.mutateAsync({
        action: "label-revoke",
        code: label.code,
        expectedLabelRevision: revision,
      });
      if (live.current?.signal.aborted) return;
      toast("Label revoked.", "neutral");
      onClose();
    } catch {
      // The question stays open and says why.
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }
  async function printOne() {
    if (!current || !whole(copies, 1, COPIES)) return;
    setDownloadError(undefined);
    await sheet.print(async (signal) => {
      const source = await imageData(
        await stickerImage(review, active, size, signal, "light"),
      );
      const [width, height] = labelSize(active, size);
      return Array.from({ length: Number(copies) }, (_, index) => ({
        key: `${label.code}-${index}`,
        code: label.code,
        source,
        width,
        height,
      }));
    });
  }
  async function downloadOne() {
    const signal = live.current?.signal;
    if (!signal || !current || sending.current) return;
    sending.current = true;
    setDownloading(true);
    setDownloadError(undefined);
    try {
      const blob = await stickerImage(review, active, size, signal);
      if (!signal.aborted) download(blob, `sharpen-${label.code}.svg`);
    } catch (failure) {
      if (!signal.aborted)
        setDownloadError(
          failure instanceof Error
            ? failure
            : new Error("Unable to download the label."),
        );
    } finally {
      sending.current = false;
      setDownloading(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(label.code);
      toast("Code copied", "neutral");
    } catch {
      // Without the right to copy, the code is selected instead.
      if (line.current) window.getSelection()?.selectAllChildren(line.current);
    }
  }

  if (denied || (error && !pending))
    return (
      <Unopened
        code={label.code}
        lost={denied}
        retry={() => void reload()}
        onClose={onClose}
      />
    );
  const menu = (
    <Menu
      label="Label actions"
      disabled={busy}
      trigger={
        <IconButton label="Label actions" variant="quiet" disabled={busy}>
          <Ellipsis size={22} aria-hidden />
        </IconButton>
      }
    >
      <MenuItem onClick={() => void copy()}>Copy code</MenuItem>
      <MenuItem
        destructive
        disabled={outdated}
        onClick={() => {
          write.reset();
          setRevoke(true);
        }}
      >
        Revoke code
      </MenuItem>
    </Menu>
  );
  const [width, height] = labelSize(active, size);
  const refusal = outdated
    ? "Somebody else changed this label."
    : write.error && !revoke
      ? write.error.message
      : sheet.error
        ? "Couldn’t print the label."
        : downloadError && "Couldn’t download the label.";
  const source =
    active === "compact"
      ? drawnSticker(label.code, name.trim() || label.label, size)
      : image;
  return (
    <>
      <Pane
        title={player ? nameOf(player) : "Unassigned"}
        fact={menu}
        busy={busy}
        // Height, design and copies are for this printing, and the player a
        // link suggested comes back with it: nothing to lose.
        unsaved={
          dirty &&
          (name.trim() !== label.label ||
            (player?.discord_id ?? null) !==
              (label.profile_id ?? initialPlayer?.discord_id ?? null))
        }
        onClose={onClose}
        footer={
          <div className="grind-labels-page__foot">
            {refusal && <Refusal error={write.error}>{refusal}</Refusal>}
            <div className="grind-rings-page__two grind-labels-page__two">
              {dirty || outdated ? (
                <>
                  <Button size="big" disabled={busy || !dirty} onClick={undo}>
                    Undo
                  </Button>
                  {outdated ? (
                    <Button
                      variant="primary"
                      size="big"
                      disabled={busy || pending}
                      onClick={() => void reload(true)}
                    >
                      Refresh
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="big"
                      type="submit"
                      form={form}
                      disabled={busy || pending || !name.trim()}
                    >
                      Save label
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <Button
                    size="big"
                    disabled={!current}
                    onClick={() => void downloadOne()}
                  >
                    <Download size={20} aria-hidden /> Download SVG
                  </Button>
                  <Button
                    data-tour="grind-print"
                    variant="primary"
                    size="big"
                    disabled={!current || !whole(copies, 1, COPIES)}
                    onClick={() => void printOne()}
                  >
                    {sheet.error ? (
                      "Try again"
                    ) : (
                      <>
                        <Printer size={20} aria-hidden /> Print label
                      </>
                    )}
                  </Button>
                </>
              )}
            </div>
          </div>
        }
      >
        <Mat
          waiting={Boolean(undrawn || !source)}
          head={player && nameOf(player)}
        >
          {undrawn ? (
            <Trouble
              action={
                <Button variant="quiet" onClick={() => void preview.refetch()}>
                  Try again
                </Button>
              }
            >
              Couldn’t draw the sticker.
            </Trouble>
          ) : source ? (
            <img
              key={`${width}-${height}`}
              src={source}
              alt="Skate label preview"
              style={
                { "--w": width / 25.4, "--h": height / 25.4 } as CSSProperties
              }
            />
          ) : (
            <i className="grind-labels-page__ghost" data-paint="steel" />
          )}
        </Mat>
        <p className="grind-labels-page__code">
          <code ref={line}>{label.code}</code>
          <IconButton
            label="Copy code"
            variant="quiet"
            onClick={() => void copy()}
          >
            <Copy size={20} aria-hidden />
          </IconButton>
          <span>{day(label.created_at, zone)}</span>
          {!framed && menu}
        </p>
        {/* What this printing is stands by the picture it changes. */}
        <fieldset className="grind-labels-page__print" disabled={busy}>
          <div>
            <strong aria-hidden="true">Height</strong>
            <Slab
              label="Height"
              value={String(size)}
              disabled={busy}
              onChange={(value) => setSize(Number(value) as LabelHeight)}
              options={HEIGHTS.map(([value, words]) => ({
                value,
                label: words,
              }))}
            />
          </div>
          <Count
            label="Copies"
            error={
              whole(copies, 1, COPIES) ? undefined : `Choose 1 to ${COPIES}.`
            }
            value={copies}
            onChange={setCopies}
            min={1}
            max={COPIES}
            disabled={busy}
          />
        </fieldset>
        <form
          id={form}
          className="grind-labels-page__form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {player ? (
            <div className="grind-labels-page__owner">
              <Person profile={player} />
              <p>
                <strong>{nameOf(player)}</strong>
                <span>{player.team_name || "No team"}</span>
              </p>
              <Button disabled={busy} onClick={() => setPlayer(undefined)}>
                Clear
              </Button>
            </div>
          ) : (
            <Picker guild={guildId} onPick={setPlayer} />
          )}
          <label className="grind-labels-page__name">
            <strong>Label name</strong>
            <input
              name="label"
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
              maxLength={40}
              autoComplete="off"
              required
            />
          </label>
          <fieldset
            className="grind-labels-page__design"
            data-tour="grind-design"
            disabled={busy}
          >
            <div data-wide="">
              <strong aria-hidden="true">Design</strong>
              <Slab
                label="Design"
                value={active}
                disabled={busy}
                onChange={setVariant}
                options={DESIGNS.map(([value, words]) => ({
                  value,
                  label: words,
                  disabled: !can[value] || (dirty && value !== "compact"),
                }))}
              />
            </div>
          </fieldset>
        </form>
      </Pane>
      {revoke && !outdated && (
        <ConfirmDialog
          title="Revoke label code?"
          tone="danger"
          cancel="Keep code"
          confirm="Revoke code"
          busy={busy}
          disabled={pending}
          error={write.error}
          onClose={() => {
            write.reset();
            setRevoke(false);
          }}
          onConfirm={() => void revokeCode()}
        >
          <p className="grind-labels-page__cost">
            <CircleMinus size={20} aria-hidden /> Printed labels with this code
            will stop working.
          </p>
          <div className="grind-labels-page__owner" data-asked>
            {profile && <Person profile={profile} />}
            <p>
              <strong>{profile ? nameOf(profile) : "Unassigned"}</strong>
              <code>{label.code}</code>
            </p>
          </div>
        </ConfirmDialog>
      )}
      {sheet.sheet}
    </>
  );
}
