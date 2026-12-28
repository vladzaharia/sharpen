import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { Printer, TriangleAlert } from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  AddButton,
  Button,
  Chips,
  Empty,
  SearchField,
  Table,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Plate } from "../../../packages/ui/src/plate";
import { counted } from "../../../src/copy";
import { publicUrl } from "../../../src/hosts";
import type { Profile } from "../../../src/profiles";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import {
  ApiError,
  get,
  type LabelInventory,
  profileQuery,
  workspaceKey,
} from "../../client";
import { accessRefused } from "../../query-client";
import { grindPaths } from "../../routes";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Pending } from "../../ui";
import { useDraftPage } from "../../use-current-page";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { FailedRead } from "../office/states";
import { useWorkDialog } from "./dialog";
import {
  batchWords,
  cellsOf,
  inOrder,
  type LabelRow,
  papersOf,
  playerLabels,
  tally,
} from "./label-list";
import {
  AllBatches,
  batchName,
  LabelPane,
  NewBatch,
  Paper,
  PrintBatch,
} from "./label-panes";
import { batchStickers, drawnSticker, usePrint } from "./label-paper";
import css from "./labels-page.css?url";
import { day } from "./ring-panes";
import ringsCss from "./rings-page.css?url";
import { NoAccess, StockPlace, Unread, wornWords } from "./stock-parts";
import { StockScene } from "./stock-scene";

declare module "@tanstack/react-router" {
  interface HistoryState {
    labelFromList?: true;
    /** The batch that was made just now. */
    labelMade?: string;
  }
}

const TITLE = "Labels";
const SIGN = <Sign of="labels" />;
const PAGE = 100;

type Opened = "new" | "all" | "print";

const labelsQuery = (
  guild: string,
  values: Record<string, string | undefined>,
) => ({
  queryKey: [...workspaceKey(guild), "labels", values],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<LabelInventory>("/api/labels", { guild, values, signal }),
});

export function Labels() {
  const { guild } = useWorkspace();
  const { batch, id } = useSearch({ strict: false });
  return (
    <Inventory key={`${guild}:${batch ?? ""}:${id ?? ""}`} guild={guild} />
  );
}

function Inventory({ guild }: { guild: string }) {
  const search = useSearch({ strict: false });
  const { q, state, batch, id, code } = search;
  const navigate = useNavigate();
  const router = useRouter();
  const location = useLocation();
  const client = useQueryClient();
  const { markInput, isDraftCurrent } = useDraftPage();
  const { grind, value: opened, show } = useWorkDialog<Opened>();
  const path = grind ? grindPaths.labels : "/labels";
  const values = { q, state, batch, offset: search.offset };
  const target = useQuery({
    ...profileQuery(guild, id),
    enabled: Boolean(id),
    refetchOnMount: "always",
  });
  const inventory = useQuery({
    ...labelsQuery(guild, values),
    placeholderData: keepPreviousData,
  });
  const data = inventory.data;
  const free = useQuery({
    ...labelsQuery(guild, { q, state: "unassigned" }),
    enabled: Boolean(id && q),
    placeholderData: keepPreviousData,
  });
  const pending = inventory.isPlaceholderData;
  const found = target.data?.profile;
  const player =
    id &&
    target.isFetchedAfterMount &&
    !target.error &&
    found?.discord_id === id
      ? found
      : undefined;
  const write = useWrite(guild, data?.csrf ?? "", true, "always");
  const sheet = usePrint(!code && !pending);
  const [seen, setSeen] = useState<Error>();
  const [none, setNone] = useState(false);
  const zone = data?.timeZone ?? DEFAULT_TIMEZONE;

  const labelSearch = (next: Record<string, string | undefined>) =>
    scopedSearch(search, guild, { id, ...values, ...next });
  const [needle, setNeedle] = useState(q ?? "");
  const query = needle.trim() || undefined;
  const pushed = useRef(q || undefined);
  const filtering = Boolean(query || state || batch);
  const reading = !data || pending || query !== (q || undefined);
  function filter(next: Record<string, string | undefined>, replace = false) {
    pushed.current = "q" in next ? next.q : query;
    void navigate({
      to: path,
      search: labelSearch({ offset: undefined, q: query, ...next }),
      replace,
      resetScroll: false,
    });
  }
  function clear() {
    setNeedle("");
    filter({ q: undefined, state: undefined, batch: undefined });
  }
  useEffect(() => {
    if (pushed.current === (q || undefined)) return;
    pushed.current = q || undefined;
    setNeedle(q ?? "");
  }, [q]);
  // A status or batch selection commits the pending search as one address.
  // biome-ignore lint/correctness/useExhaustiveDependencies: filter captures the current route, but this timer is only for an unpublished query.
  useEffect(() => {
    if (opened || code || query === (q || undefined)) return;
    const timer = setTimeout(() => {
      if (isDraftCurrent()) filter({ q: query }, true);
    }, 250);
    return () => clearTimeout(timer);
  }, [query, q, opened, code, isDraftCurrent]);

  const submitting = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = opened === "new";
    return () => {
      active.current = false;
    };
  }, [opened]);
  /** The reader has gone on since this was asked. */
  const left = () => router.history.location.state.key !== location.state.key;
  async function createBatch(count: number) {
    if (submitting.current || !data) return;
    submitting.current = true;
    try {
      const result = await write.mutateAsync({ action: "label-create", count });
      if (!active.current || left()) return;
      await navigate({
        to: path,
        search: scopedSearch(search, guild, { batch: result.batchId, id }),
        state: { labelMade: result.batchId },
        replace: true,
      });
      toast("Label batch created.", "neutral");
    } catch {
      // The pane says why, and keeps the number.
    } finally {
      submitting.current = false;
    }
  }
  const create = () => {
    write.reset();
    show("new");
  };

  /** What was read before for another address and is still true. */
  const kept = (other: Record<string, string | undefined>) => {
    const { queryKey } = labelsQuery(guild, other);
    return client.getQueryState(queryKey)?.isInvalidated
      ? undefined
      : client.getQueryData<LabelInventory>(queryKey);
  };
  const base = state
    ? kept({ ...values, state: undefined, offset: undefined })
    : reading
      ? undefined
      : data;
  const whole =
    base && !search.offset && (batch || base.total <= base.labels.length)
      ? base.labels
      : undefined;
  const own = player?.codes.map(
    (item): LabelRow => ({
      ...item,
      revoked_at: null,
      profile_id: player.discord_id,
      player_name: player.person?.name ?? null,
      player_number: player.person?.number ?? null,
    }),
  );
  const mine = own && playerLabels(own, free.data?.labels ?? [], needle);
  // A player's list is their active labels only, so it has no statuses to count.
  const counts = whole && tally(whole);
  // Nothing of theirs matches, and the free ones are still on their way.
  const seeking =
    !mine?.length && Boolean(query) && (query !== q || free.isFetching);
  const rows: LabelRow[] | undefined = mine
    ? seeking
      ? undefined
      : mine
    : reading
      ? undefined
      : whole && !state
        ? inOrder(data.labels)
        : data.labels;
  const known = [
    // A batch keeps its words and squares whatever is chosen below, so every answer still good is read, the newest last.
    ...client
      .getQueryCache()
      .findAll({ queryKey: [...workspaceKey(guild), "labels"] })
      .filter((query) => !query.state.isInvalidated)
      .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt)
      .flatMap(
        (query) =>
          (query.state.data as LabelInventory | undefined)?.labels ?? [],
      ),
    ...(reading ? [] : data.labels),
  ];
  const seenCodes = new Map(known.map((label) => [label.code, label]));
  const batches = data?.batches ?? [];
  const chosen = batches.find((item) => item.batch_id === batch);
  const dates = new Map(
    batches.map((item) => [item.batch_id, batchName(item, batches, zone)]),
  );
  const offset = Math.max(0, Math.floor(Number(search.offset) || 0));
  const empty = !id && !reading && !data.labels.length && !filtering && !offset;
  const total = batches.length
    ? batches.reduce((sum, item) => sum + item.count, 0)
    : undefined;

  function printBatch() {
    setNone(false);
    if (
      batch &&
      !q &&
      !state &&
      data?.labels.every((label) => label.revoked_at)
    )
      setNone(true);
    else show("print");
  }
  async function print() {
    if (!batch) return;
    setSeen(sheet.error);
    await sheet.print((signal) => batchStickers(guild, batch, signal));
    if (router.history.location.state.key === location.state.key) show();
  }
  const fault = none
    ? "No active labels in this batch."
    : sheet.error && sheet.error !== seen && opened !== "print"
      ? "Couldn’t print the labels."
      : undefined;

  /** The next free label with this player filled in, or a new batch when there is none. */
  const [looking, setLooking] = useState(false);
  async function another() {
    setLooking(true);
    try {
      const free = await client.fetchQuery(
        labelsQuery(guild, { state: "unassigned" }),
      );
      if (left()) return;
      const next = free.labels[0];
      if (next)
        void navigate({
          to: path,
          search: labelSearch({ code: next.code }),
          state: { labelFromList: true },
          resetScroll: false,
        });
      else create();
    } catch {
      if (!left()) toast("Couldn’t load labels", "error");
    } finally {
      setLooking(false);
    }
  }

  const beside = Boolean(opened || code) || undefined;
  const missing = id && !player && !target.isFetching;
  const newBatch = (
    <AddButton
      data-tour={grind ? "grind-new-batch" : "office-new-batch"}
      aria-haspopup="dialog"
      variant="primary"
      disabled={sheet.printing}
      onClick={create}
    >
      Add batch
    </AddButton>
  );
  // Grind's page fails on steel, Front Office's in the form of its empty pages.
  const failed = (what: "labels" | "this player", retry: () => void) =>
    grind ? (
      <Unread page said={`Couldn’t load ${what}`} retry={retry} />
    ) : (
      <FailedRead what={what} retry={retry} />
    );
  const everyone = (label: string) => (
    <Link
      className={buttonClass({ variant: "secondary" })}
      to={path}
      search={scopedSearch(search, guild)}
    >
      {label}
    </Link>
  );
  const refused =
    accessRefused(inventory.error) || (id && accessRefused(target.error));

  const body = refused ? (
    grind ? (
      <NoAccess what="Sharpening" />
    ) : (
      <div role="alert">
        <Empty
          poster
          action={
            <a
              className={buttonClass({ variant: "secondary" })}
              href={publicUrl("/apps", window.location.origin)}
            >
              My apps
            </a>
          }
        >
          Sharpening access required
        </Empty>
      </div>
    )
  ) : inventory.error && !data ? (
    failed("labels", () => void inventory.refetch())
  ) : missing &&
    !(target.error instanceof ApiError && target.error.status < 500) &&
    target.error ? (
    failed("this player", () => void target.refetch())
  ) : missing ? (
    <Empty poster action={everyone("Show all labels")}>
      Player not found
    </Empty>
  ) : !data || (id && !player) ? (
    <Ghosts />
  ) : empty ? (
    <StockScene lines={["No labels", "yet"]} art="labels">
      {newBatch}
    </StockScene>
  ) : (
    <div className="grind-labels-page">
      {player ? (
        <div className="grind-labels-page__for">
          <Owner
            profile={player}
            said={counted(player.codes.length, "label")}
          />
          <div>
            {everyone("Show everyone")}
            <AddButton disabled={looking} onClick={() => void another()}>
              Add label
            </AddButton>
          </div>
          {player.codes.length > 0 && (
            <ul className="grind-labels-page__own">
              {player.codes.map((item) => (
                <li key={item.code}>
                  <img src={drawnSticker(item.code, item.label)} alt="" />
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        batches.length > 0 && (
          <section className="grind-labels-page__papers" aria-label="Batches">
            {papersOf(batches, batch).map((item) => {
              const cells = cellsOf(item, [...seenCodes.values()]);
              return (
                <button
                  key={item.batch_id}
                  type="button"
                  aria-pressed={item.batch_id === batch}
                  onClick={() =>
                    filter({
                      batch:
                        item.batch_id === batch ? undefined : item.batch_id,
                    })
                  }
                >
                  <Paper
                    count={item.count}
                    cells={cells}
                    made={location.state.labelMade === item.batch_id}
                  />
                  <b>{dates.get(item.batch_id)}</b>
                  <small>
                    {batchWords(item.count, cells) ??
                      counted(item.count, "label")}
                  </small>
                </button>
              );
            })}
            {batches.length > 5 && (
              <Button aria-haspopup="dialog" onClick={() => show("all")}>
                All {batches.length} batches
              </Button>
            )}
          </section>
        )
      )}
      {fault && (
        <div className="grind-rings-page__unread" role="alert">
          <TriangleAlert size={22} aria-hidden />
          <strong>{fault}</strong>
          <Button
            variant="quiet"
            onClick={() => {
              setSeen(sheet.error);
              setNone(false);
              if (!none) show("print");
            }}
          >
            {none ? "Close" : "Try again"}
          </Button>
        </div>
      )}
      <div className="grind-labels-page__tools">
        <SearchField
          label="Find a label"
          hideLabel
          placeholder="Find a label"
          maxLength={100}
          value={needle}
          onChange={(event) => {
            markInput();
            setNeedle(event.currentTarget.value);
          }}
        />
        {!player && (
          <Chips
            single
            label="Status"
            value={[state ?? "all"]}
            onChange={([value]) =>
              filter({ state: value === "all" ? undefined : value })
            }
            options={(
              [
                ["all", "All"],
                ["assigned", "Assigned"],
                ["unassigned", "Unassigned"],
                ["revoked", "Revoked"],
              ] as const
            ).map(([value, label]) => ({
              value,
              label,
              count:
                counts &&
                (value !== "all"
                  ? counts[value]
                  : counts.assigned + counts.unassigned + counts.revoked),
            }))}
          />
        )}
        {batch && !player && (chosen || data.labels.length > 0) && (
          <Button
            className="grind-labels-page__batch"
            data-tour={grind ? "grind-print-batch" : "office-print-batch"}
            aria-haspopup="dialog"
            disabled={sheet.printing || reading}
            onClick={printBatch}
          >
            <Printer size={18} aria-hidden /> Print batch
          </Button>
        )}
      </div>
      {(player ? Boolean(query) && free.error : inventory.error) ? (
        <Unread
          said="Couldn’t load labels"
          retry={() => void (player ? free : inventory).refetch()}
        />
      ) : !rows ? (
        <Ghosts />
      ) : rows.length ? (
        <List
          rows={rows}
          zone={zone}
          dates={dates}
          open={code}
          link={(label) => ({
            to: path,
            search: labelSearch({ code: label.code }),
            state: { labelFromList: true as const },
          })}
        />
      ) : player && !own?.length && !query ? (
        <Empty>{player.person?.name ?? "This player"} has no labels</Empty>
      ) : (
        <Empty action={<Button onClick={clear}>Clear filters</Button>}>
          No labels match
        </Empty>
      )}
      {!reading &&
        !batch &&
        !player &&
        (offset > 0 || offset + PAGE < data.total) && (
          <div className="grind-labels-page__pager">
            {offset > 0 && (
              <Link
                className={buttonClass({ variant: "secondary" })}
                to={path}
                search={labelSearch({
                  offset: String(Math.max(0, offset - PAGE)),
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
            {offset + PAGE < data.total && (
              <Link
                className={buttonClass({ variant: "secondary" })}
                to={path}
                search={labelSearch({ offset: String(offset + PAGE) })}
              >
                Next
              </Link>
            )}
          </div>
        )}
    </div>
  );
  // Nothing says yet what the page is, so nothing of it is promised.
  if (!data && !inventory.isFetched && !refused)
    return (
      <>
        <Styles href={ringsCss} />
        <Styles href={css} />
        <Pending page />
      </>
    );
  return (
    <div className="grind-labels-page">
      <StockPlace
        id={TITLE}
        title={TITLE}
        sign={SIGN}
        fact={missing || !data ? undefined : total}
        action={
          !empty && !refused ? (
            <div className="grind-rings-page__acts" data-beside={beside}>
              {newBatch}
            </div>
          ) : undefined
        }
      >
        <Styles href={ringsCss} />
        <Styles href={css} />
        <div className="grind-rings-page__stock grind-labels-page__stock">
          {body}
        </div>
        {opened === "new" && (
          <NewBatch
            ready={Boolean(data)}
            busy={write.isPending}
            error={write.error}
            onClose={() => show()}
            onCreate={(count) => void createBatch(count)}
          />
        )}
        {opened === "all" && (
          <AllBatches
            batches={batches}
            zone={zone}
            chosen={batch}
            onClose={() => show()}
            onPick={(value) => filter({ batch: value }, true)}
          />
        )}
        {opened === "print" && batch && (
          <PrintBatch
            guild={guild}
            batch={batch}
            name={dates.get(batch)}
            busy={sheet.printing}
            onClose={() => show()}
            onPrint={() => void print()}
          />
        )}
        {code && (!id || player) && (
          <LabelPane
            key={code}
            guild={guild}
            code={code}
            initialPlayer={player}
            zone={zone}
            onClose={() => {
              if (router.history.location.state.key !== location.state.key)
                return;
              if (location.state.labelFromList) router.history.back();
              else
                void navigate({
                  to: path,
                  search: labelSearch({ code: undefined }),
                  replace: true,
                });
            }}
          />
        )}
        {sheet.sheet}
      </StockPlace>
    </div>
  );
}

function Ghosts() {
  return (
    <div
      className="grind-rings-page__ghosts"
      role="status"
      aria-label="Loading"
    >
      {[58, 42, 66, 48, 55, 58].map((width, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: these never move
        <i key={index} style={{ "--w": `${width}%` } as CSSProperties} />
      ))}
    </div>
  );
}

/** Who a label belongs to. */
export function Owner({ profile, said }: { profile: Profile; said: string }) {
  const { person } = profile;
  return (
    <div className="grind-labels-page__owner">
      <Plate
        number={person?.number}
        name={person?.name}
        label={person?.number ? wornWords(person.number) : undefined}
      />
      <p>
        <strong>{person?.name ?? "Player"}</strong>
        <span>{said}</span>
      </p>
    </div>
  );
}

function List({
  rows,
  zone,
  dates,
  open,
  link,
}: {
  rows: LabelRow[];
  zone: string;
  dates: Map<string, string>;
  open?: string;
  link: (label: LabelRow) => {
    to: string;
    search: ReturnType<typeof scopedSearch>;
    state: { labelFromList: true };
  };
}) {
  const first = rows.find((label) => !label.revoked_at);
  return (
    <div className="grind-labels-page__list">
      <Table
        label={TITLE}
        headers={["Player", "Label", "Code", "Batch"]}
        rows={rows.map((label) => {
          const {
            code,
            player_number: number,
            player_name: name,
            revoked_at: revoked,
          } = label;
          const who = name || (revoked ? label.label : "Unassigned");
          return {
            key: code,
            className: revoked
              ? "grind-labels-page__off"
              : code === open
                ? "grind-labels-page__on"
                : undefined,
            cells: [
              <span key="player" className="grind-labels-page__who">
                <Plate
                  number={number}
                  name={name}
                  label={number ? wornWords(number) : undefined}
                />
                <span>
                  {revoked ? (
                    <>
                      {who} <em>Revoked</em>
                    </>
                  ) : (
                    <Link
                      {...link(label)}
                      aria-haspopup="dialog"
                      aria-label={[who, number && `#${number}`, code]
                        .filter(Boolean)
                        .join(", ")}
                      resetScroll={false}
                      data-tour={label === first ? "grind-code" : undefined}
                    >
                      {who}
                    </Link>
                  )}
                  {label.label !== who && <small>{label.label}</small>}
                </span>
              </span>,
              label.label === who ? "" : label.label,
              <code key="code">{code}</code>,
              (label.batch_id && dates.get(label.batch_id)) ||
                day(label.created_at, zone),
            ],
          };
        })}
      />
    </div>
  );
}
