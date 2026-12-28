import {
  CircleMinus,
  ExternalLink,
  Link,
  Unlink,
  UserMinus,
  Users,
} from "lucide-react";
import { useState } from "react";
import { Button, Segmented } from "../../../packages/ui/src";
import { JOIN_ACTION, UNDO_JOIN, UNLINK_LEAGUE } from "../../../src/copy";
import { dayLabel } from "../../../src/core/game-clock";
import type { PlayerRow } from "../../../src/team/players";
import { Crest, emojiCrest } from "../../brand";
import { DiscordSign } from "../../parts/known-from";
import { PersonField } from "../../shell/pick-person";
import { Styles } from "../../shell/styles";
import css from "./links.css?url";
import { OfficePane, type PaneRow, PaneRows } from "./parts/office-pane";
import { chipText, type PlayersView, playerName } from "./players-list";

type Account = PlayersView["accounts"][number];
type LeaguePlayer = PlayerRow["links"][number];
export type MergeFields = Partial<
  Record<"name" | "number" | "team", "account" | "player">
>;

const accountName = (account: Account) => account.name || "Discord account";

/** What a choice takes away, said in its confirmation. */
export function Loses({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="office-links__loses">
      <Styles href={css} />
      {lines.map((line) => (
        <li key={line}>
          <CircleMinus aria-hidden size={18} />
          {line}
        </li>
      ))}
    </ul>
  );
}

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
        <Button
          variant="primary"
          disabled={busy || !discordId}
          onClick={() => onPick(discordId)}
        >
          Link account
        </Button>
      }
    >
      <PersonField
        label="Account"
        what="accounts"
        people={accounts.map((a) => ({
          id: a.discordId,
          name: accountName(a),
          number: a.number,
        }))}
        value={discordId}
        empty="Choose an account"
        disabled={busy}
        onChange={setDiscordId}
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
  becomes,
  onMerge,
  onClose,
}: {
  account: Account;
  row: PlayerRow;
  busy: boolean;
  error: Error | null;
  /** The letters the link puts into effect, one line each. */
  becomes: readonly string[];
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
      title="Review join"
      fact={row.team || undefined}
      busy={busy}
      onClose={onClose}
      error={error}
      refusal={error?.message}
      footer={
        <>
          {becomes.map((line) => (
            <p key={line} className="office-becomes">
              {line}
            </p>
          ))}
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => onMerge(fields)}
          >
            {JOIN_ACTION}
          </Button>
        </>
      }
    >
      <PaneRows
        label="Records"
        rows={[
          {
            key: "account",
            sign: <DiscordSign />,
            name: accountName(account),
            under: ["Discord account"],
            end: "Joins it",
          },
          {
            key: "player",
            number: row.number,
            name: playerName(row),
            under: ["Player record"],
            end: "Stays",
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
  timeZone,
  busy,
  onUnlink,
  onClose,
}: {
  row: PlayerRow;
  teams: PlayersView["teams"] extends (infer T)[] ? Map<string, T> : never;
  timeZone: string;
  busy: boolean;
  onUnlink(player: LeaguePlayer): void;
  onClose(): void;
}) {
  return (
    <OfficePane title="League" fact={playerName(row)} onClose={onClose}>
      {row.links.length === 0 && (
        <p className="office-pane__note">Not linked</p>
      )}
      {row.links.map((player) => {
        const linked = row.history.find(
          (item) =>
            item.subject === "link:player-league" && item.after === player.ref,
        );
        const rows: PaneRow[] = [
          {
            key: "record",
            sign: (
              <PlayerClub
                team={player.teamId ? teams.get(player.teamId) : undefined}
                name={player.leagueTeam}
              />
            ),
            name: [player.name, player.number].filter(Boolean).join(" "),
            under: [player.leagueTeam ?? ""],
            end: linked && `Linked ${day(linked.at, timeZone)}`,
          },
        ];
        if (player.url)
          rows.push({
            key: "profile",
            sign: <ExternalLink aria-hidden size={20} />,
            name: "League profile",
            href: player.url,
          });
        if (row.personId)
          rows.push({
            key: "unlink",
            sign: <CircleMinus aria-hidden size={20} />,
            name: UNLINK_LEAGUE,
            danger: true,
            blocked: busy,
            onPress: () => onUnlink(player),
          });
        return (
          <PaneRows key={player.ref} label={chipText(player)} rows={rows} />
        );
      })}
    </OfficePane>
  );
}

const happened = (row: PlayerRow) =>
  [
    ...row.passedOver.map((item) => ({
      key: `${item.at}-${item.target}-${item.chosen}`,
      at: item.at,
      name: `Passed over for ${item.chosen} by ${item.by}`,
      sign: <UserMinus aria-hidden size={20} />,
    })),
    ...row.history.map((item) => ({
      key: `${item.at}-${item.subject}-${item.after}`,
      at: item.at,
      sign:
        item.subject === "merge" ? (
          <Users aria-hidden size={20} />
        ) : item.after ? (
          <Link aria-hidden size={20} />
        ) : (
          <Unlink aria-hidden size={20} />
        ),
      name:
        item.subject === "merge"
          ? item.after
            ? "Joined"
            : "Unlinked account"
          : item.after
            ? "Linked to the league"
            : "Unlinked from the league",
    })),
  ].sort((a, b) => b.at - a.at);

/** A day of the record's past, with its year once that is not this one. */
const day = (at: number, timeZone: string) =>
  dayLabel(at / 1000, Date.now() / 1000, timeZone);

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
  const events = happened(row);
  // The join that can be undone is one row: its event gives it the date.
  const standing = row.merge
    ? row.history.find((item) => item.subject === "merge" && item.after)
    : undefined;
  const merged: PaneRow[] = row.merge
    ? [
        {
          key: "merge",
          sign: <Users aria-hidden size={20} />,
          name: `Joined with ${row.merge.name || "Discord account"}`,
          under: standing ? [day(standing.at, timeZone)] : undefined,
          end: (
            <Button disabled={busy} onClick={onUndo}>
              {UNDO_JOIN}
            </Button>
          ),
        },
      ]
    : [];
  return (
    <OfficePane title={`${playerName(row)}’s record`} onClose={onClose}>
      <PaneRows
        label="History"
        rows={[
          ...merged,
          ...events
            .filter(
              (event) =>
                !standing ||
                event.key !==
                  `${standing.at}-${standing.subject}-${standing.after}`,
            )
            .map((event) => ({
              key: event.key,
              sign: event.sign,
              name: event.name,
              end: day(event.at, timeZone),
            })),
        ]}
      />
    </OfficePane>
  );
}

function PlayerClub({
  team,
  name,
}: {
  team?: { name: string; logo_emoji_id?: string | null };
  name?: string | null;
}) {
  return team && <Crest team={emojiCrest(team, name)} size={22} decorative />;
}
