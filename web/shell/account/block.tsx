import {
  type QueryClient,
  queryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Ban } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { ListRow, move, RowList, SearchField } from "../../../packages/ui/src";
import type {
  BlockList,
  BlockSource,
  PersonBlock,
} from "../../../src/team/blocks";
import { JerseyDisc } from "../../brand";
import { get, post, profileQuery, workspaceKey } from "../../client";
import { offlineOf } from "../../offline/attached";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Modal,
  Pending,
  Sheet,
  toast,
} from "../../ui";
import { useTabletUp } from "../../use-tablet-up";
import { Styles } from "../styles";
import styles from "./block.css?url";

const path = "/api/people/blocks";
type Choice =
  | ({ action: "block" } & BlockSource)
  | { action: "unblock"; id: string; personId?: string };
type Selection = { choice: Choice; name: string };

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
  if (offlineOf(client)?.signal.get().on === false)
    throw new Error(
      choice.action === "block"
        ? "Blocking needs a signal"
        : "Unblocking needs a signal",
    );
  const profile = client.getQueryData(profileQuery(guild).queryKey);
  if (!profile || profile.guildId !== guild) throw new Error("Sign in again.");
  const body =
    choice.action === "block" ? choice : { action: "unblock", id: choice.id };
  const updated = await post<BlockList>(path, guild, profile.csrf, {
    ...body,
    requestId,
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
  { choice, name }: Selection,
  list: BlockList,
  onChanged?: () => void,
) {
  const back = opposite(choice, list);
  const said = name.charAt(0).toUpperCase() + name.slice(1);
  toast(
    choice.action === "block" ? `${said} is blocked` : `${said} is unblocked`,
    "success",
    {
      scope: "people-blocks",
      sign: <Ban aria-hidden />,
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
      paint="snow"
      onConfirm={() => void submit()}
      onClose={onClose}
      busy={saving}
      error={error}
    >
      <p>
        {block
          ? "Their announcements, reply notes and contact details are hidden from you. Nudges and sub requests between you stop. Games and rosters stay."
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
}: {
  guild: string;
  target: BlockSource;
  name?: string | null;
  account?: string;
  onBlocked?: () => void;
  onUndone?: () => void;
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
  return (
    <>
      <Button
        variant={sender ? "quiet" : "danger"}
        aria-haspopup="dialog"
        onClick={() =>
          choose({
            choice: { action: "block", ...target },
            name: known || (sender ? "this sender" : "this teammate"),
          })
        }
      >
        {sender ? "Block sender" : `Block ${known || "teammate"}`}
      </Button>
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

function since(at: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).formatToParts(at * 1000);
  const say = (type: string) => parts.find((p) => p.type === type)?.value;
  return `Since ${say("weekday")} ${say("month")} ${say("day")}`;
}

export function BlockedPeople({
  guild,
  onClose,
}: {
  guild: string;
  onClose: () => void;
}) {
  const Layer = useTabletUp() ? Modal : Sheet;
  const [find, look] = useState("");
  const [selection, choose] = useState<Selection>();
  const landed = useRef<string>(undefined);
  const { data, isError, error, refetch } = useQuery(blocksQuery(guild));
  const numbers = useRef(new Map<string, string>());
  for (const p of data?.players ?? [])
    numbers.current.set(p.personId, p.number);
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
  const players = (data?.players ?? [])
    .filter(
      (p) => p.name.toLowerCase().includes(words) || p.number.startsWith(words),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Layer
      title="Blocked people"
      sign={<Ban aria-hidden />}
      fact={data?.blocked.length || undefined}
      wide
      onClose={onClose}
    >
      <Styles href={styles} />
      {isError ? (
        <Failure error={error} retry={() => void refetch()} />
      ) : !data ? (
        <Pending />
      ) : (
        <div className="shell-block">
          {data.blocked.length ? (
            <RowList
              label="Blocked people"
              cells={{ lead: true, action: true }}
            >
              {data.blocked.map((b) => {
                const number = b.personId && numbers.current.get(b.personId);
                return (
                  <ListRow
                    key={b.id}
                    ref={land}
                    data-person={b.personId}
                    lead={
                      number ? (
                        <JerseyDisc number={number} size={40} />
                      ) : (
                        <Ban size={22} aria-hidden />
                      )
                    }
                    name={<bdi>{b.name}</bdi>}
                    meta={since(b.at)}
                    action={
                      <Button
                        aria-label={`Unblock ${b.name}`}
                        aria-haspopup="dialog"
                        onClick={() =>
                          choose({ name: b.name, choice: unblock(b) })
                        }
                      >
                        Unblock
                      </Button>
                    }
                  />
                );
              })}
            </RowList>
          ) : (
            <Empty>Nobody blocked</Empty>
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
                      lead={<JerseyDisc number={p.number} size={40} />}
                      name={<bdi>{p.name}</bdi>}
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
      )}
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
          }}
        />
      )}
    </Layer>
  );
}

export function BlockedPeopleRow({ guild }: { guild: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListRow
        name="Blocked people"
        lead={<Ban size={21} aria-hidden />}
        open={
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          />
        }
      />
      {open && <BlockedPeople guild={guild} onClose={() => setOpen(false)} />}
    </>
  );
}
