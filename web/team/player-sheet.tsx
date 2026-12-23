import { Link, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import {
  linkAccountReplaces,
  linkAccountTitle,
  OPEN_IN_DISCORD,
  PLAYER_REMOVE,
  REMOVE_PLAYER_NOTE,
  removePlayerTitle,
  UNDO_MERGE,
  UNLINK_LEAGUE,
  undoMergeBody,
  undoMergeTitle,
} from "../../src/copy";
import type { PlayerRow, Status } from "../../src/team/players";
import {
  chipText,
  leagueKey,
  type PlayersView,
  playerName,
  reasons,
  suggestionRefs,
} from "../apps/office/players-list";
import { PageSheet } from "../apps/page-actions";
import { JerseyDisc } from "../brand";
import { ApiError } from "../client";
import { ListRow, RowList } from "../list";
import { TeamCrest } from "../office-roster";
import {
  type BadgeState,
  Button,
  ConfirmDialog,
  Form,
  Modal,
  Notice,
  SelectField,
  StatusBadge,
  when,
} from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";

type Suggestion = PlayerRow["suggestions"][number];
type LeaguePlayer = PlayerRow["links"][number];
type TeamRef = PlayersView["teams"][number];
type Account = PlayersView["accounts"][number];
type MergeField = "name" | "number" | "team";
const MERGE_FIELDS: { field: MergeField; label: string }[] = [
  { field: "name", label: "Name" },
  { field: "number", label: "Number" },
  { field: "team", label: "Team" },
];

/** Only exceptions and outcomes get a badge; Review and League only are the ordinary states of a row. */
const STATUS_BADGE: Partial<Record<Status, BadgeState>> = {
  conflict: "conflict",
  "not-on-league": "not-on-league",
  ignored: "ignored",
};
/** Every badge a player has: the sheet shows all of them. */
function playerBadges(row: PlayerRow): BadgeState[] {
  const status = row.status ? STATUS_BADGE[row.status] : undefined;
  return [
    ...(status ? [status] : []),
    ...(row.suspended
      ? (["suspended"] as const)
      : row.likely
        ? (["likely-suspension"] as const)
        : []),
  ];
}
function PlayerBadges({ row }: { row: PlayerRow }) {
  const badges = playerBadges(row);
  if (!badges.length) return null;
  return (
    <span className="actions player-badges">
      {badges.map((state) => (
        <StatusBadge key={state} status={state} />
      ))}
    </span>
  );
}

/** Keep the league spelling or number only when it differs from the jersey and title. */
function leagueIdentity(
  row: PlayerRow,
  player: Pick<LeaguePlayer, "name" | "number" | "leagueTeam">,
) {
  return chipText({
    ...player,
    name: player.name === row.name ? "" : player.name,
    number: player.number === row.number ? "" : player.number,
  });
}

function LeagueLink({ url }: { url: string | null }) {
  return url ? (
    <a
      className="button button--secondary"
      href={url}
      target="_blank"
      rel="noreferrer"
    >
      League profile
    </a>
  ) : null;
}

type Intent =
  | { kind: "move"; suggestion: Suggestion }
  | { kind: "unlink"; player: LeaguePlayer }
  | { kind: "remove"; team: Pick<TeamRef, "id" | "name"> }
  | { kind: "undo" | "add" }
  | { kind: "merge" | "link"; account: Account };

/** One player of the list. */
export function PlayerSheet({
  row,
  data,
  teams,
  busy,
  error,
  reset,
  run,
  onClose,
}: {
  row: PlayerRow;
  data: PlayersView;
  teams: Map<string, TeamRef>;
  busy: boolean;
  error: Error | null;
  reset: () => void;
  run: (payload: object, done?: () => void) => void;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const [intent, setIntent] = useState<Intent>();
  const ask = (next?: Intent) => {
    reset();
    setIntent(next);
  };
  const close = () => ask();
  const stale = error instanceof ApiError && error.field === "matches";
  const confirmProps = { busy, error, disabled: stale, onClose: close };
  const name = playerName(row);
  const { personId, discord } = row;
  const leagueOnly = !personId;
  const target = row.links[0]?.ref;
  const membership = [...new Set([...row.teams, ...row.leagueTeams])]
    .map((id) => teams.get(id)?.name)
    .filter(Boolean)
    .join(", ");
  const accounts = data.accounts.filter((a) => a.personId !== personId);
  const otherPlayer = (other: { personId: string; name: string }) => {
    const player =
      data.players.find((item) => item.personId === other.personId) ??
      accounts.find((item) => item.personId === other.personId);
    return [
      other.name,
      player?.number && `#${player.number}`,
      player?.team && `· ${player.team}`,
    ]
      .filter(Boolean)
      .join(" ");
  };
  const linkAccount = (discordId: string) => {
    const account = accounts.find((a) => a.discordId === discordId);
    if (account) ask({ kind: personId ? "merge" : "link", account });
  };
  const linking = intent?.kind === "link" ? intent.account : undefined;
  const candidateIds = row.candidates.map((item) => item.personId);
  const add = () =>
    run(
      {
        action: "player-add",
        targetRef: target,
        expectedCandidates: candidateIds,
      },
      onClose,
    );
  const passOver = row.candidates
    .filter((item) => item.personId !== linking?.personId)
    .map(otherPlayer);
  const replacing =
    linking && target ? linking.leagueLinks[leagueKey(target)] : undefined;
  const previous =
    linking && target ? linking.leagueLinkRefs?.[leagueKey(target)] : undefined;
  const previousLink = (s: Suggestion) =>
    row.links.find(
      (link) => leagueKey(link.ref) === leagueKey(s.ref) && link.ref !== s.ref,
    );
  const events = [
    ...row.passedOver.map((item) => ({
      key: `${item.at}-${item.target}-${item.chosen}`,
      at: item.at,
      label: `Passed over for ${item.chosen} by ${item.by}`,
    })),
    ...row.history.map((item) => ({
      key: `${item.at}-${item.subject}-${item.after}`,
      at: item.at,
      label:
        item.subject === "merge"
          ? item.after
            ? "Merged"
            : "Unlinked account"
          : item.after
            ? "Linked"
            : "Unlinked",
    })),
  ].sort((a, b) => b.at - a.at);
  const item = (s: Suggestion) => ({
    personId,
    targetRef: s.ref,
    expectedSuggestions: suggestionRefs(row),
  });
  const link = (s: Suggestion, move: boolean) =>
    run(
      {
        action: "player-link",
        items: [item(s)],
        expectedCandidates: [
          personId,
          ...s.others.map((item) => item.personId),
        ],
        ...(move ? { move: true } : {}),
        expectedLink: {
          holderId: s.holder?.personId ?? null,
          previous: previousLink(s)?.ref ?? null,
          accountId: discord?.id ?? null,
        },
      },
      onClose,
    );
  const decide = (s: Suggestion) => {
    const moving = s.holder || previousLink(s);
    return (
      <>
        <Button
          disabled={busy}
          onClick={() =>
            run({ action: "player-dismiss", items: [item(s)] }, onClose)
          }
        >
          {s.claim ? "Decline" : "Dismiss"}
        </Button>
        <Button
          variant={row.suggestions.length === 1 ? "primary" : "secondary"}
          disabled={busy}
          onClick={() =>
            moving || s.others.length
              ? ask({ kind: "move", suggestion: s })
              : link(s, false)
          }
        >
          {moving ? "Move link" : "Confirm"}
        </Button>
      </>
    );
  };
  const single = row.suggestions.length === 1 ? row.suggestions[0] : undefined;
  const flag = (keep: boolean) =>
    run(
      {
        action: "player-ignore",
        subjects: [personId ? `person:${personId}` : `league:${target}`],
        ...(keep ? { flag: "non-league" } : {}),
        clear: keep ? row.keep : row.status === "ignored",
      },
      onClose,
    );
  const moving = intent?.kind === "move" ? intent.suggestion : undefined;
  const replaces = moving && !!(moving.holder || previousLink(moving));
  return (
    <PageSheet
      title={name}
      onClose={onClose}
      busy={busy}
      titleContent={
        <div className="team-person">
          {row.number && <JerseyDisc number={row.number} size={40} />}
          <div>
            <h2>{name}</h2>
            {membership && <span>{membership}</span>}
          </div>
        </div>
      }
      footer={
        single ? (
          decide(single)
        ) : leagueOnly && target ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              row.candidates.length ? ask({ kind: "add" }) : add()
            }
          >
            Add as player
          </Button>
        ) : undefined
      }
    >
      <PlayerBadges row={row} />
      {!intent && error && <Notice tone="error">{error.message}</Notice>}
      {row.suggestions.length > 0 && (
        <section className="player-facts" data-tour="office-match-evidence">
          <h3>
            {row.suggestions.length === 1
              ? "Suggested link"
              : "Suggested links"}
          </h3>
          {row.suggestions.map((s) => (
            <div className="player-match" key={s.ref}>
              <div className="team-person">
                <TeamCrest
                  team={s.teamId ? teams.get(s.teamId) : undefined}
                  displayName={s.leagueTeam}
                />
                <div>
                  <strong>{leagueIdentity(row, s) || chipText(s)}</strong>
                  <span>
                    {[reasons(s.evidence), s.claim ? "Claimed" : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              </div>
              {(s.holder || s.others.length > 0 || previousLink(s)) && (
                <dl className="roster-facts">
                  {s.holder && (
                    <div>
                      <dt>Linked to</dt>
                      <dd>{otherPlayer(s.holder)}</dd>
                    </div>
                  )}
                  {s.others.length > 0 && (
                    <div>
                      <dt>Also suggested</dt>
                      <dd>{s.others.map(otherPlayer).join(", ")}</dd>
                    </div>
                  )}
                  {previousLink(s) && (
                    <div>
                      <dt>Replaces</dt>
                      <dd>{previousLink(s)?.name}</dd>
                    </div>
                  )}
                </dl>
              )}
              {s.url && (
                <div className="actions">
                  <LeagueLink url={s.url} />
                </div>
              )}
              {!single && <div className="actions">{decide(s)}</div>}
            </div>
          ))}
        </section>
      )}
      {(row.positions ||
        discord ||
        row.links.length > 0 ||
        row.candidates.length > 0) && (
        <section className="player-facts">
          <h3>Membership</h3>
          <dl className="roster-facts">
            {row.positions && (
              <div>
                <dt>Position</dt>
                <dd>{row.positions}</dd>
              </div>
            )}
            {discord?.name && discord.name !== name && (
              <div>
                <dt>Discord</dt>
                <dd>{discord.name}</dd>
              </div>
            )}
            {row.links.map((player) => (
              <div key={player.ref}>
                <dt>League</dt>
                <dd>{leagueIdentity(row, player) || chipText(player)}</dd>
              </div>
            ))}
            {row.candidates.length > 0 && (
              <div>
                <dt>Possible matches</dt>
                <dd>{row.candidates.map((item) => item.name).join(", ")}</dd>
              </div>
            )}
          </dl>
          {discord && (
            <div className="actions">
              <Link
                className="button button--secondary"
                to="/profile"
                search={scopedSearch(search, guild, { id: discord.id })}
              >
                View profile
              </Link>
              <a
                className="button button--secondary"
                href={`https://discord.com/users/${discord.id}`}
                target="_blank"
                rel="noreferrer"
              >
                {OPEN_IN_DISCORD}
              </a>
            </div>
          )}
          {row.links.map((player) => (
            <div key={player.ref} className="actions">
              {row.links.length > 1 && <strong>{chipText(player)}</strong>}
              <LeagueLink url={player.url} />
              {personId && (
                <Button
                  variant="quiet"
                  className="is-danger"
                  disabled={busy}
                  onClick={() => ask({ kind: "unlink", player })}
                >
                  {UNLINK_LEAGUE}
                </Button>
              )}
            </div>
          ))}
        </section>
      )}
      {!discord && accounts.length > 0 && (
        <SelectField
          label="Link account"
          options={accounts.map((a) => ({
            value: a.discordId,
            label: a.number
              ? `${a.name || "Discord account"} #${a.number}`
              : a.name || "Discord account",
          }))}
          value=""
          empty="Choose an account"
          disabled={busy}
          onValueChange={linkAccount}
        />
      )}
      {row.merge && (
        <div className="player-removal">
          <strong>{row.merge.name || "Discord account"}</strong>
          <Button
            variant="quiet"
            className="is-danger"
            disabled={busy}
            onClick={() => ask({ kind: "undo" })}
          >
            {UNDO_MERGE}
          </Button>
        </div>
      )}
      {events.length > 0 && (
        <section className="player-facts roster-list">
          <h3>History</h3>
          <RowList label="History" cells={{}}>
            {events.map((event) => (
              <ListRow
                key={event.key}
                name={event.label}
                meta={when(event.at / 1000, data.timeZone)}
              />
            ))}
          </RowList>
        </section>
      )}
      {row.removable.map((team) => (
        <div className="player-removal" key={team.id}>
          <strong>{team.name}</strong>
          <Button
            variant="quiet"
            className="is-danger"
            disabled={busy}
            onClick={() => ask({ kind: "remove", team })}
          >
            {PLAYER_REMOVE}
          </Button>
        </div>
      ))}
      {(personId || target) && (
        <div className="player-flags actions">
          {personId && (row.status === "not-on-league" || row.keep) && (
            <Button disabled={busy} onClick={() => flag(true)}>
              {row.keep ? "Stop keeping" : "Keep"}
            </Button>
          )}
          <Button variant="quiet" disabled={busy} onClick={() => flag(false)}>
            {row.status === "ignored" ? "Unignore" : "Ignore"}
          </Button>
        </div>
      )}
      {intent?.kind === "add" && (
        <ConfirmDialog
          {...confirmProps}
          title={`Add ${name} as a separate player?`}
          confirm="Add as player"
          tone="danger"
          onConfirm={add}
        >
          <p>Passes over {passOver.join(", ")}.</p>
        </ConfirmDialog>
      )}
      {intent?.kind === "unlink" && (
        <ConfirmDialog
          {...confirmProps}
          title={`${UNLINK_LEAGUE} ${name} from the league?`}
          confirm={UNLINK_LEAGUE}
          tone="danger"
          onConfirm={() =>
            run(
              {
                action: "player-unlink",
                personId,
                targetRef: intent.player.ref,
              },
              onClose,
            )
          }
        >
          <p>{chipText(intent.player)}</p>
        </ConfirmDialog>
      )}
      {intent?.kind === "merge" && personId && (
        <MergeModal
          account={intent.account}
          row={row}
          busy={busy}
          onClose={close}
          error={error}
          onMerge={(fields) =>
            run(
              {
                action: "player-merge",
                personId,
                discordId: intent.account.discordId,
                fields,
              },
              onClose,
            )
          }
        />
      )}
      {linking && target && (
        <ConfirmDialog
          {...confirmProps}
          title={linkAccountTitle(linking.name || "the account", name)}
          confirm="Link"
          onConfirm={() =>
            run(
              {
                action: "player-link",
                items: [{ personId: linking.personId, targetRef: target }],
                expectedCandidates: candidateIds,
                ...(replacing ? { move: true } : {}),
                expectedLink: {
                  holderId: null,
                  previous: previous ?? null,
                  accountId: linking.discordId,
                },
              },
              onClose,
            )
          }
        >
          {replacing && <p>{linkAccountReplaces(replacing)}</p>}
          {passOver.length > 0 && <p>Passes over {passOver.join(", ")}.</p>}
        </ConfirmDialog>
      )}
      {intent?.kind === "remove" && personId && (
        <ConfirmDialog
          {...confirmProps}
          title={removePlayerTitle(name)}
          confirm={PLAYER_REMOVE}
          tone="danger"
          onConfirm={() =>
            run(
              { action: "player-remove", personId, teamId: intent.team.id },
              onClose,
            )
          }
        >
          <strong>{intent.team.name}</strong>
          <p>{REMOVE_PLAYER_NOTE}</p>
        </ConfirmDialog>
      )}
      {intent?.kind === "undo" && row.merge && (
        <ConfirmDialog
          {...confirmProps}
          title={undoMergeTitle(row.merge.name || "the account")}
          confirm={UNDO_MERGE}
          tone="danger"
          onConfirm={() =>
            run(
              {
                action: "player-account-unlink",
                discordId: row.merge?.discordId,
              },
              onClose,
            )
          }
        >
          <strong>
            {name}
            {row.number ? ` #${row.number}` : ""}
          </strong>
          <p>{undoMergeBody(row.merge.name || "The account")}</p>
        </ConfirmDialog>
      )}
      {moving && (
        <ConfirmDialog
          {...confirmProps}
          title={`${replaces ? "Move" : "Link"} ${chipText(moving)}?`}
          confirm={replaces ? "Move link" : "Confirm"}
          cancel={replaces ? "Keep current" : "Cancel"}
          tone="danger"
          onConfirm={() => link(moving, !!replaces)}
        >
          <dl className="roster-facts">
            {moving.holder && (
              <div>
                <dt>From</dt>
                <dd>{otherPlayer(moving.holder)}</dd>
              </div>
            )}
            <div>
              <dt>To</dt>
              <dd>
                {name}
                {row.number ? ` #${row.number}` : ""}
              </dd>
            </div>
            {moving.others.length > 0 && (
              <div>
                <dt>Passes over</dt>
                <dd>{moving.others.map(otherPlayer).join(", ")}</dd>
              </div>
            )}
            {previousLink(moving) && (
              <div>
                <dt>Replaces</dt>
                <dd>{previousLink(moving)?.name}</dd>
              </div>
            )}
          </dl>
        </ConfirmDialog>
      )}
    </PageSheet>
  );
}

/** Merge profiles (design 6.5): one choice per field that differs, the account holder's value first. */
function MergeModal({
  account,
  row,
  error,
  busy,
  onClose,
  onMerge,
}: {
  account: Account;
  row: PlayerRow;
  error: Error | null;
  busy: boolean;
  onClose: () => void;
  onMerge: (fields: Partial<Record<MergeField, "account" | "player">>) => void;
}) {
  const player: Record<MergeField, string> = {
    name: row.name,
    number: row.number,
    team: row.team,
  };
  const differ = MERGE_FIELDS.filter(
    ({ field }) =>
      account[field] && player[field] && account[field] !== player[field],
  );
  const [fields, setFields] = useState<
    Partial<Record<MergeField, "account" | "player">>
  >(() => Object.fromEntries(differ.map(({ field }) => [field, "account"])));
  return (
    <Modal
      title="Merge profiles"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="merge-profiles"
            variant="primary"
            disabled={busy}
          >
            Merge
          </Button>
        </>
      }
    >
      <Form
        id="merge-profiles"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          onMerge(fields);
        }}
      >
        {error && <Notice tone="error">{error.message}</Notice>}
        <dl className="roster-facts">
          <div>
            <dt>Discord account</dt>
            <dd>{account.name}</dd>
          </div>
          <div>
            <dt>Player record</dt>
            <dd>{playerName(row)}</dd>
          </div>
        </dl>
        {differ.map(({ field, label }) => (
          <fieldset className="join-options" key={field}>
            <legend>{label}</legend>
            {(["account", "player"] as const).map((side) => (
              <label key={side}>
                <input
                  type="radio"
                  name={field}
                  value={side}
                  checked={fields[field] === side}
                  onChange={() => setFields({ ...fields, [field]: side })}
                />
                {side === "account" ? account[field] : player[field]}
              </label>
            ))}
          </fieldset>
        ))}
      </Form>
    </Modal>
  );
}
