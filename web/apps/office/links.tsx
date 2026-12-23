import { MessageCircle } from "lucide-react";
import { useState } from "react";
import { Button, Segmented, SelectField } from "../../../packages/ui/src";
import { UNDO_MERGE, UNLINK_LEAGUE } from "../../../src/copy";
import type { PlayerRow } from "../../../src/team/players";
import { TeamCrest } from "../../office-roster";
import { Styles } from "../../shell/styles";
import { when } from "../../ui";
import css from "./links.css?url";
import { OfficePane, type PaneRow, PaneRows } from "./parts/office-pane";
import { chipText, type PlayersView, playerName } from "./players-list";

type Account = PlayersView["accounts"][number];
type LeaguePlayer = PlayerRow["links"][number];
export type MergeFields = Partial<
  Record<"name" | "number" | "team", "account" | "player">
>;

const accountName = (account: Account) => account.name || "Discord account";

/** Which Discord account is this player. Picking one only asks what comes next. */
export function LinkAccountPane({
  accounts,
  initial = "",
  busy,
  onPick,
  onClose,
}: {
  accounts: Account[];
  initial?: string;
  busy: boolean;
  onPick(discordId: string): void;
  onClose(): void;
}) {
  const [discordId, setDiscordId] = useState(initial);
  return (
    <OfficePane
      title="Link account"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Back
          </Button>
          <Button
            variant="primary"
            disabled={busy || !discordId}
            onClick={() => onPick(discordId)}
          >
            Link account
          </Button>
        </>
      }
    >
      <SelectField
        label="Account"
        options={accounts.map((a) => ({
          value: a.discordId,
          label: a.number ? `${accountName(a)} #${a.number}` : accountName(a),
        }))}
        value={discordId}
        empty="Choose an account"
        disabled={busy}
        onValueChange={setDiscordId}
      />
    </OfficePane>
  );
}

const FIELDS = [
  { field: "name", label: "Name" },
  { field: "number", label: "Number" },
  { field: "team", label: "Team" },
] as const;

/** An account that has its own profile joins a player record: one choice for each field that differs, the account's value first. */
export function MergePane({
  account,
  row,
  busy,
  error,
  onMerge,
  onClose,
}: {
  account: Account;
  row: PlayerRow;
  busy: boolean;
  error: Error | null;
  onMerge(fields: MergeFields): void;
  onClose(): void;
}) {
  const differ = FIELDS.filter(
    ({ field }) =>
      account[field] && row[field] && account[field] !== row[field],
  );
  const [fields, setFields] = useState<MergeFields>(() =>
    Object.fromEntries(differ.map(({ field }) => [field, "account"])),
  );
  return (
    <OfficePane
      title="Merge profiles"
      fact={row.team || undefined}
      busy={busy}
      onClose={onClose}
      refusal={error?.message}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Back
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => onMerge(fields)}
          >
            Merge
          </Button>
        </>
      }
    >
      <PaneRows
        label="Records"
        rows={[
          {
            key: "account",
            sign: <MessageCircle aria-hidden size={20} />,
            name: accountName(account),
            under: ["Discord account"],
            end: [account.name, account.number].filter(Boolean).join(" "),
          },
          {
            key: "player",
            number: row.number,
            name: playerName(row),
            under: ["Player record"],
          },
        ]}
      />
      <div className="office-pane__fields">
        {differ.map(({ field, label }) => (
          <Segmented
            key={field}
            label={label}
            value={fields[field]}
            disabled={busy}
            options={[
              { value: "account", label: account[field] },
              { value: "player", label: row[field] },
            ]}
            onValueChange={(side) =>
              setFields({ ...fields, [field]: side as "account" | "player" })
            }
          />
        ))}
      </div>
    </OfficePane>
  );
}

/** The league records behind a player: their profile there, and Unlink. */
export function LeaguePane({
  row,
  teams,
  busy,
  onUnlink,
  onClose,
}: {
  row: PlayerRow;
  teams: PlayersView["teams"] extends (infer T)[] ? Map<string, T> : never;
  busy: boolean;
  onUnlink(player: LeaguePlayer): void;
  onClose(): void;
}) {
  return (
    <OfficePane title="League" fact={playerName(row)} onClose={onClose}>
      <Styles href={css} />
      {row.links.length === 0 && (
        <p className="office-pane__note">Not linked</p>
      )}
      <ul className="office-links__records" aria-label="League">
        {row.links.map((player) => (
          <li key={player.ref}>
            <TeamCrest
              team={player.teamId ? teams.get(player.teamId) : undefined}
              displayName={player.leagueTeam}
            />
            <span className="office-pane__who">
              <b>{chipText(player)}</b>
            </span>
            <span className="office-links__do">
              {player.url && (
                <a
                  className="button button--secondary"
                  href={player.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  League profile
                </a>
              )}
              {row.personId && (
                <Button
                  variant="quiet"
                  className="is-danger"
                  disabled={busy}
                  onClick={() => onUnlink(player)}
                >
                  {UNLINK_LEAGUE}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </OfficePane>
  );
}

const happened = (row: PlayerRow) =>
  [
    ...row.passedOver.map((item) => ({
      key: `${item.at}-${item.target}-${item.chosen}`,
      at: item.at,
      name: `Passed over for ${item.chosen} by ${item.by}`,
    })),
    ...row.history.map((item) => ({
      key: `${item.at}-${item.subject}-${item.after}`,
      at: item.at,
      name:
        item.subject === "merge"
          ? item.after
            ? "Merged"
            : "Unlinked account"
          : item.after
            ? "Linked"
            : "Unlinked",
    })),
  ].sort((a, b) => b.at - a.at);

/** Whether a player has a record to open. */
export const hasHistory = (row: PlayerRow) =>
  !!row.merge || row.passedOver.length > 0 || row.history.length > 0;

/** What was done to a record, newest first, with the one thing that can be undone at the top. */
export function HistoryPane({
  row,
  timeZone,
  busy,
  onUndo,
  onClose,
}: {
  row: PlayerRow;
  timeZone: string;
  busy: boolean;
  onUndo(): void;
  onClose(): void;
}) {
  const merged: PaneRow[] = row.merge
    ? [
        {
          key: "merge",
          name: `Merged with ${row.merge.name || "Discord account"}`,
          end: (
            <Button disabled={busy} onClick={onUndo}>
              {UNDO_MERGE}
            </Button>
          ),
        },
      ]
    : [];
  return (
    <OfficePane title={`${playerName(row)}'s record`} onClose={onClose}>
      <PaneRows
        label="History"
        rows={[
          ...merged,
          ...happened(row).map((event) => ({
            key: event.key,
            name: event.name,
            end: when(event.at / 1000, timeZone),
          })),
        ]}
      />
    </OfficePane>
  );
}
