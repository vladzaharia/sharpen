import { Temporal } from "@js-temporal/polyfill";
import {
  type QueryClient,
  queryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Ban,
  Ellipsis,
  Megaphone,
  UserMinus,
  UserPlus,
  UserRoundX,
} from "lucide-react";
import { type ReactNode, useCallback, useRef, useState } from "react";
import {
  Action,
  ListRow,
  Menu,
  MenuItem,
  move,
  Plate,
  RowList,
  SearchField,
} from "../../../packages/ui/src";
import { BLOCKED_PEOPLE, POSITION_NAMES } from "../../../src/copy";
import { dayLabel } from "../../../src/core/game-clock";
import type {
  BlockList,
  BlockSource,
  PersonBlock,
} from "../../../src/team/blocks";
import {
  ApiError,
  get,
  isRefusal,
  post,
  profileQuery,
  workspaceKey,
} from "../../client";
import { offlineOf } from "../../offline/attached";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Pending,
  toast,
} from "../../ui";
import { Styles } from "../styles";
import styles from "./block.css?url";

const path = "/api/people/blocks";
type Choice =
  | ({ action: "block" } & BlockSource)
  | { action: "unblock"; id: string; personId?: string };
/** `said` is what the toast calls somebody without a name. */
type Selection = { choice: Choice; name: string; said?: string };

const blocksQuery = (guild: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "people-blocks"],
    queryFn: ({ signal }) => get<BlockList>(path, { guild, signal }),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });

/** Undefined when another person signed in meanwhile. */
async function send(
  client: QueryClient,
  guild: string,
  { choice, requestId }: { choice: Choice; requestId: string },
) {
  const unheard = () =>
    new Error(
      choice.action === "block"
        ? "Blocking needs a signal"
        : "Unblocking needs a signal",
    );
  // A signal that just dropped has not failed a request yet.
  if (!navigator.onLine || offlineOf(client)?.signal.get().on === false)
    throw unheard();
  const profile = client.getQueryData(profileQuery(guild).queryKey);
  if (!profile || profile.guildId !== guild) throw new Error("Sign in again.");
  const body =
    choice.action === "block" ? choice : { action: "unblock", id: choice.id };
  const updated = await post<BlockList>(path, guild, profile.csrf, {
    ...body,
    requestId,
  }).catch((error) => {
    // What fetch throws when no answer came at all.
    throw error instanceof TypeError ? unheard() : error;
  });
  const { queryKey } = blocksQuery(guild);
  await client.cancelQueries({ queryKey });
  const viewer = client.getQueryData(profileQuery(guild).queryKey);
  if (viewer?.profile.discord_id !== profile.profile.discord_id) return;
  client.setQueryData(queryKey, (old) => old && updated);
  return updated;
}

/** Discard stale notices and personal fields even if the refresh fails.
 * Never touch the device's queue of unsent lineup or game changes. */
function refresh(client: QueryClient, guild: string, block: boolean) {
  if (block) void offlineOf(client)?.blocked(guild);
  void client.resetQueries({
    queryKey: workspaceKey(guild),
    predicate: ({ queryKey: [, , section, view] }) =>
      (section === "player" &&
        ["home", "games", "game", "person", "schedule"].includes(
          String(view),
        )) ||
      section === "person-phone" ||
      section === "gameday-game" ||
      section === "gameday-home-game" ||
      (section === "gameday-today" &&
        (view === undefined ||
          ["home", "calendar", "players", "subs"].includes(String(view)))),
  });
}

/** The other way around, where the answer still says how. */
function opposite(choice: Choice, list: BlockList): Choice | undefined {
  if (choice.action === "block") {
    if (choice.source !== "player") return;
    const entry = list.blocked.find((b) => b.personId === choice.person);
    return entry && { action: "unblock", id: entry.id };
  }
  const player = list.players.find((p) => p.personId === choice.personId);
  return (
    player && {
      action: "block",
      source: "player",
      person: player.personId,
      team: player.team,
    }
  );
}

function tell(
  client: QueryClient,
  guild: string,
  { choice, name, said: other }: Selection,
  list: BlockList,
  onChanged?: () => void,
) {
  const back = opposite(choice, list);
  const words = other ?? name;
  const said = words.charAt(0).toUpperCase() + words.slice(1);
  toast(
    choice.action === "block" ? `${said} is blocked` : `${said} is unblocked`,
    "success",
    {
      scope: "people-blocks",
      // The bar over the person says they are shut out. Being let back in needs no sign.
      sign: choice.action === "block" ? <Ban aria-hidden /> : undefined,
      undo:
        back &&
        (() =>
          void send(client, guild, {
            choice: back,
            requestId: crypto.randomUUID(),
          })
            .then((updated) => {
              if (!updated) return;
              onChanged?.();
              refresh(client, guild, back.action === "block");
            })
            .catch((error: Error) => toast(error.message, "error"))),
    },
  );
}

function Confirm({
  guild,
  selection,
  onClose,
  onDone,
  onUndone,
}: {
  guild: string;
  selection: Selection;
  onClose: () => void;
  onDone: () => void;
  onUndone?: () => void;
}) {
  const client = useQueryClient();
  const [saving, save] = useState(false);
  const [error, fail] = useState<Error | null>(null);
  const { choice, name } = selection;
  const block = choice.action === "block";
  const confirm = block ? "Block" : "Unblock";
  const [requestId] = useState(() => crypto.randomUUID());
  async function submit() {
    if (saving) return;
    save(true);
    fail(null);
    try {
      const updated = await send(client, guild, { choice, requestId });
      if (!updated) return;
      onDone();
      refresh(client, guild, block);
      tell(client, guild, selection, updated, onUndone);
    } catch (err) {
      fail(err as Error);
    } finally {
      save(false);
    }
  }
  return (
    <ConfirmDialog
      title={`${confirm} ${name}?`}
      confirm={confirm}
      cancel={block ? "Cancel" : "Keep blocked"}
      tone={block ? "danger" : "primary"}
      onConfirm={() => void submit()}
      onClose={onClose}
      busy={saving}
      error={error}
    >
      <p>
        {block
          ? "Their announcements, reply notes and contact details are hidden from you. Nudges and sub requests between you stop in this club. Games and rosters stay."
          : "They can reach you again, as your settings allow."}
      </p>
    </ConfirmDialog>
  );
}

export function BlockButton({
  guild,
  target,
  name,
  account,
  onBlocked,
  onUndone,
  more,
  also,
}: {
  guild: string;
  target: BlockSource;
  name?: string | null;
  account?: string;
  onBlocked?: () => void;
  onUndone?: () => void;
  /** In an actions row, behind "More". */
  more?: boolean;
  /** Further items of that menu. */
  also?: ReactNode;
}) {
  const [selection, choose] = useState<Selection>();
  const client = useQueryClient();
  if (
    account &&
    client.getQueryData(profileQuery(guild).queryKey)?.profile.discord_id ===
      account
  )
    return null;
  const sender = target.source !== "player";
  const known = name?.trim();
  const label = sender ? "Block sender" : `Block ${known || "teammate"}`;
  const ask = () =>
    choose({
      choice: { action: "block", ...target },
      name: known || (sender ? "this sender" : "this teammate"),
    });
  return (
    <>
      {more ? (
        <Menu
          label="More"
          trigger={<Action sign={<Ellipsis aria-hidden />}>More</Action>}
        >
          {also}
          <MenuItem destructive onClick={ask}>
            <UserRoundX aria-hidden />
            {label}
          </MenuItem>
        </Menu>
      ) : (
        <Button
          variant={sender ? "quiet" : "danger"}
          aria-haspopup="dialog"
          onClick={ask}
        >
          {label}
        </Button>
      )}
      {selection && (
        <Confirm
          guild={guild}
          selection={selection}
          onClose={() => choose(undefined)}
          onDone={() => {
            choose(undefined);
            onBlocked?.();
          }}
          onUndone={onUndone}
        />
      )}
    </>
  );
}

/** For the menu, which never asks: what the page read last. */
export function useBlockedCount(guild: string) {
  const { data } = useQuery({ ...blocksQuery(guild), enabled: false });
  return data?.blocked.length || undefined;
}

/** Asked only when their page already keeps the person out of reach. */
export function useBlocked(guild: string, person: string, ask: boolean) {
  const { data } = useQuery({ ...blocksQuery(guild), enabled: ask });
  return ask ? data?.blocked.find((b) => b.personId === person) : undefined;
}

/** In place of the ways to reach a person. */
export function Blocked({
  guild,
  entry,
  onUnblocked,
}: {
  guild: string;
  entry: PersonBlock;
  onUnblocked?: () => void;
}) {
  const [asked, ask] = useState(false);
  return (
    <div className="shell-block__person">
      <Styles href={styles} />
      <p>
        <Ban size={20} aria-hidden />
        <span>
          You blocked <bdi>{entry.name}</bdi>
        </span>
      </p>
      <Button aria-haspopup="dialog" onClick={() => ask(true)}>
        Unblock {entry.name}
      </Button>
      {asked && (
        <Confirm
          guild={guild}
          selection={{ name: entry.name, choice: unblock(entry) }}
          onClose={() => ask(false)}
          onDone={() => {
            ask(false);
            onUnblocked?.();
          }}
          onUndone={onUnblocked}
        />
      )}
    </div>
  );
}

const unblock = ({ id, personId }: PersonBlock): Choice => ({
  action: "unblock",
  id,
  personId,
});

const since = (at: number) =>
  `Since ${dayLabel(at, Date.now() / 1000, Temporal.Now.timeZoneId())}`;

/** Somebody the reader may not name is told apart by how they reached the reader. */
const HIDDEN = {
  ask: { sign: UserPlus, name: "this sender", said: "Sender" },
  announcement: { sign: Megaphone, name: "this sender", said: "Sender" },
  player: { sign: UserMinus, name: "this teammate", said: "Former teammate" },
} as const;

const MARKS = {
  captain: { letter: "C", word: "Captain" },
  alternate: { letter: "A", word: "Alternate" },
} as const;

type Shown = Pick<BlockList["players"][number], "name" | "number" | "mark">;

/** Who has no number is told by two letters. */
const lettersOf = (name: string) =>
  name
    .split(/\s+/)
    .map((word) => Array.from(word)[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

function Jersey({ name, number, mark }: Shown) {
  const own = mark && MARKS[mark];
  return (
    <Plate
      number={number || lettersOf(name)}
      letter={own?.letter}
      size={36}
      label={[number ? `Jersey ${number}` : "No jersey number", own?.word]
        .filter(Boolean)
        .join(", ")}
    />
  );
}

function BlockedRow({
  entry,
  land,
  choose,
}: {
  entry: PersonBlock;
  land: (row: HTMLLIElement | null) => void;
  choose: (selection: Selection) => void;
}) {
  const hidden = "hidden" in entry ? HIDDEN[entry.hidden] : undefined;
  const Sign = hidden?.sign;
  const called = hidden
    ? entry.name.charAt(0).toLowerCase() + entry.name.slice(1)
    : entry.name;
  return (
    <ListRow
      ref={land}
      data-person={entry.personId}
      lead={
        "hidden" in entry ? (
          Sign && <Sign size={22} aria-hidden />
        ) : (
          <Jersey name={entry.name} number={entry.number} mark={entry.mark} />
        )
      }
      name={<bdi>{entry.name}</bdi>}
      meta={since(entry.at)}
      action={
        <Button
          aria-label={`Unblock ${called}`}
          aria-haspopup="dialog"
          onClick={() =>
            choose({
              name: hidden?.name ?? entry.name,
              said: hidden?.said,
              choice: unblock(entry),
            })
          }
        >
          Unblock
        </Button>
      }
    />
  );
}

/** Who is blocked, and whom the reader could block. */
export function BlockedPeople({ guild }: { guild: string }) {
  const [find, look] = useState("");
  const [selection, choose] = useState<Selection>();
  const landed = useRef<string>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const { data, error, isPaused, refetch } = useQuery(blocksQuery(guild));
  const land = useCallback((row: HTMLLIElement | null) => {
    if (!row || row.dataset.person !== landed.current) return;
    landed.current = undefined;
    move(
      row,
      { transform: "translateY(0)", opacity: 1 },
      { from: { transform: "translateY(-26px)", opacity: 0 }, ms: 420 },
    );
  }, []);
  const words = find.trim().toLowerCase();
  const players = data?.players.filter(
    (p) => p.name.toLowerCase().includes(words) || p.number.startsWith(words),
  );
  // Without a signal a first read waits instead of failing.
  const unread = error ?? (isPaused && !data ? new Error("No signal") : null);
  // Only a refusal and a lost signal have words of their own. A list that is
  // not found has still to be read.
  const failed = unread instanceof TypeError ? new Error("No signal") : unread;
  const failure = failed && (
    <Failure
      error={failed}
      what={
        failed instanceof ApiError && !isRefusal(failed)
          ? "blocked people"
          : undefined
      }
      retry={() => void refetch()}
    />
  );
  const list = data && players && (
    <div className="shell-block" ref={root} tabIndex={-1}>
      <Styles href={styles} />
      {failure}
      {data.blocked.length ? (
        <RowList label={BLOCKED_PEOPLE} cells={{ lead: true, action: true }}>
          {data.blocked.map((entry) => (
            <BlockedRow
              key={entry.id}
              entry={entry}
              land={land}
              choose={choose}
            />
          ))}
        </RowList>
      ) : (
        <Empty poster>Nobody blocked</Empty>
      )}
      {!!data.players.length && (
        <section>
          <h2>Block a player</h2>
          <SearchField
            label="Name or number"
            hideLabel
            placeholder="Name or number"
            value={find}
            onChange={(event) => look(event.currentTarget.value)}
          />
          {players.length ? (
            <RowList
              label="Block a player"
              cells={{ lead: true, action: true }}
            >
              {players.map((p) => (
                <ListRow
                  key={p.personId}
                  item={p.personId}
                  lead={
                    <Jersey name={p.name} number={p.number} mark={p.mark} />
                  }
                  name={<bdi>{p.name}</bdi>}
                  meta={p.position && POSITION_NAMES[p.position]}
                  action={
                    <Button
                      aria-label={`Block ${p.name}`}
                      aria-haspopup="dialog"
                      onClick={() =>
                        choose({
                          name: p.name,
                          choice: {
                            action: "block",
                            source: "player",
                            team: p.team,
                            person: p.personId,
                          },
                        })
                      }
                    >
                      Block
                    </Button>
                  }
                />
              ))}
            </RowList>
          ) : (
            <Empty>Nobody by that name</Empty>
          )}
        </section>
      )}
    </div>
  );
  // The question stands apart, so that no read takes it or its answer away.
  return (
    <>
      {list || failure || <Pending />}
      {selection && (
        <Confirm
          guild={guild}
          selection={selection}
          onClose={() => choose(undefined)}
          onDone={() => {
            const { choice } = selection;
            if (choice.action === "block" && choice.source === "player")
              landed.current = choice.person;
            look("");
            choose(undefined);
            // The row that was pressed has gone, and the focus with it.
            requestAnimationFrame(() => {
              if (document.activeElement?.matches("body"))
                root.current?.focus({ preventScroll: true });
            });
          }}
        />
      )}
    </>
  );
}
