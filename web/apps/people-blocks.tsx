import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, UserRoundMinus, UserRoundX } from "lucide-react";
import { useState } from "react";
import { Action, ListRow, Menu, MenuItem } from "../../packages/ui/src";
import type { BlockList, BlockSource } from "../../src/team/blocks";
import { get, post, profileQuery, workspaceKey } from "../client";
import { offlineOf } from "../offline/attached";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Modal,
  Pending,
  SelectField,
  Sheet,
  toast,
} from "../ui";
import { useTabletUp } from "../use-tablet-up";

const path = "/api/people/blocks";
const key = (guild: string) => [...workspaceKey(guild), "people-blocks"];
type Choice =
  | ({ action: "block" } & BlockSource)
  | { action: "unblock"; id: string };
type Selection = { choice: Choice; name: string };

function Confirm({
  guild,
  selection,
  onClose,
  onDone,
}: {
  guild: string;
  selection: Selection;
  onClose: () => void;
  onDone: () => void;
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
      const profile = client.getQueryData(profileQuery(guild).queryKey);
      if (!profile || profile.guildId !== guild)
        throw new Error("Sign in again.");
      const updated = await post<BlockList>(path, guild, profile.csrf, {
        ...choice,
        requestId,
      });
      const queryKey = key(guild);
      await client.cancelQueries({ queryKey });
      const viewer = client.getQueryData(profileQuery(guild).queryKey);
      if (viewer?.profile.discord_id !== profile.profile.discord_id) return;
      client.setQueryData<BlockList>(queryKey, (old) => old && updated);
      // Discard stale notices and personal fields even if the refresh fails.
      // Never touch the device's queue of unsent lineup or game changes.
      onDone();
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
      toast(block ? "Person blocked." : "Person unblocked.", "success");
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
      tone={block ? "danger" : "primary"}
      onConfirm={() => void submit()}
      onClose={onClose}
      busy={saving}
      error={error}
    >
      <p>
        {block
          ? "Hide announcements, reply notes and contact details. Stop personal nudges and sub requests in this club. Games and rosters stay visible."
          : "Allow contact again in this club, subject to your settings."}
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
  more,
}: {
  guild: string;
  target: BlockSource;
  name?: string | null;
  account?: string;
  onBlocked?: () => void;
  /** In an actions row, behind "More". */
  more?: boolean;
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
  const label = sender ? "Block sender" : "Block player";
  const ask = () =>
    choose({
      choice: { action: "block", ...target },
      name: name?.trim() || (sender ? "this sender" : "this player"),
    });
  return (
    <>
      {more ? (
        <Menu
          label="More"
          trigger={<Action sign={<Ellipsis aria-hidden="true" />}>More</Action>}
        >
          <MenuItem destructive onClick={ask}>
            <UserRoundX aria-hidden="true" />
            {label}
          </MenuItem>
        </Menu>
      ) : (
        <Button variant="quiet" aria-haspopup="dialog" onClick={ask}>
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
        />
      )}
    </>
  );
}

export function BlockedPeople({
  guild,
  onClose,
}: {
  guild: string;
  onClose: () => void;
}) {
  const Layer = useTabletUp() ? Modal : Sheet;
  const [person, pick] = useState("");
  const [selection, choose] = useState<Selection>();
  const list = useQuery({
    queryKey: key(guild),
    queryFn: ({ signal }) => get<BlockList>(path, { guild, signal }),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const data = list.data;
  const player = data?.players.find((p) => p.personId === person);
  return (
    <Layer title="Blocked people" onClose={onClose}>
      {list.isError ? (
        <Failure error={list.error} retry={() => void list.refetch()} />
      ) : !data ? (
        <Pending />
      ) : (
        <div className="people-blocks">
          {!!data.players.length && (
            <div className="people-blocks-pick">
              <SelectField
                label="Teammate"
                value={player?.personId ?? ""}
                empty="Choose a teammate"
                options={data.players.map((p) => ({
                  value: p.personId,
                  label: [p.name, p.number].filter(Boolean).join(" · "),
                }))}
                onValueChange={pick}
              />
              <Button
                disabled={!player}
                aria-haspopup="dialog"
                onClick={() =>
                  player &&
                  choose({
                    name: player.name,
                    choice: {
                      action: "block",
                      source: "player",
                      team: player.team,
                      person: player.personId,
                    },
                  })
                }
              >
                Block
              </Button>
            </div>
          )}
          {data.blocked.length ? (
            <ul>
              {data.blocked.map((b) => (
                <li className="people-blocks-item" key={b.id}>
                  <span>
                    <bdi>{b.name}</bdi>
                    {!b.personId && (
                      <small>
                        {new Date(b.at * 1000).toLocaleDateString(undefined, {
                          dateStyle: "medium",
                        })}
                      </small>
                    )}
                  </span>
                  <Button
                    variant="quiet"
                    aria-label={`Unblock ${b.name}`}
                    aria-haspopup="dialog"
                    onClick={() =>
                      choose({
                        name: b.name,
                        choice: { action: "unblock", id: b.id },
                      })
                    }
                  >
                    Unblock
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No one blocked.</Empty>
          )}
        </div>
      )}
      {selection && (
        <Confirm
          guild={guild}
          selection={selection}
          onClose={() => choose(undefined)}
          onDone={() => {
            pick("");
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
        lead={<UserRoundMinus size={21} aria-hidden />}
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
