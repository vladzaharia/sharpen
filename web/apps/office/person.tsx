import { useQueries } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  Ban,
  Check,
  CircleDot,
  ExternalLink,
  EyeOff,
  Link2,
  List,
  MessageCircle,
  Pin,
  Replace,
  Shield,
  ShieldAlert,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Button, MenuItem, Segmented, Switch } from "../../../packages/ui/src";
import {
  JOIN_RECORDS,
  linkAccountReplaces,
  linkAccountTitle,
  OPEN_IN_DISCORD,
  PLAYER_REMOVE,
  REMOVE_PLAYER_NOTE,
  removePlayerTitle,
  SUSPENSIONS,
  UNDO_MERGE,
  UNLINK_LEAGUE,
  undoMergeBody,
  undoMergeTitle,
} from "../../../src/copy";
import { jerseySettings } from "../../../src/core/jerseys";
import type { PeopleState } from "../../../src/people/index";
import type { PlayerRow } from "../../../src/team/players";
import { Crest, emojiCrest } from "../../brand";
import { ApiError } from "../../client";
import { useSide } from "../../shell/area";
import { type BadgeState, ConfirmDialog, StatusBadge } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  HistoryPane,
  hasHistory,
  LeaguePane,
  LinkAccountPane,
  Loses,
  MergePane,
} from "./links";
import { OfficePane, type PaneRow, PaneRows } from "./parts/office-pane";
import {
  hollowFacts,
  LabelsRow,
  type Person,
  PersonCard,
  PersonStyles,
  ProfileTask,
  type ProfileTaskKind,
  profileRows,
  usePersonProfile,
} from "./parts/person-profile";
import { STATE_WORDS } from "./people-state";
import { letterOf, rankWrite, showsUseRoles, waitWords } from "./person-rank";
import { playerFacts } from "./player-facts";
import {
  chipText,
  leagueKey,
  type PlayersView,
  playerName,
  reasons,
  statusWord,
  suggestionRefs,
} from "./players-list";
import { FailedRead, LoadingRows } from "./states";
import { teamQuery } from "./team-data";

type Suggestion = PlayerRow["suggestions"][number];
type LeaguePlayer = PlayerRow["links"][number];
type TeamRef = PlayersView["teams"][number];
type Account = PlayersView["accounts"][number];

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

type Intent =
  | { kind: "move"; suggestion: Suggestion }
  | { kind: "unlink"; player: LeaguePlayer }
  | { kind: "remove"; team: Pick<TeamRef, "id" | "name"> }
  | { kind: "undo" | "add" | "league" | "history" }
  | { kind: "account"; chosen?: string }
  | { kind: "merge" | "link"; account: Account };

type Part = "team" | "skates" | "account";
type Rank = "player" | "alternate" | "captain";
const RANK_NAME: Record<Rank, string> = {
  player: "None",
  alternate: "Alternate",
  captain: "Captain",
};

/** The person's membership of each team they are on, or were on with a saved rank. */
function useRanks(personId: string | null, teamIds: readonly string[]) {
  const scope = useWorkspace();
  const { guild, manager } = scope;
  const reads = useQueries({
    queries: teamIds.map((id) => ({
      ...teamQuery(guild, id),
      enabled: manager && !!personId,
    })),
  });
  return {
    pending: manager && !!personId && reads.some((read) => read.isPending),
    failed: reads.find((read) => read.isError),
    teams: reads.flatMap((read) => {
      const member = read.data?.members.find((m) => m.personId === personId);
      return read.data && member
        ? [
            {
              team: read.data.team,
              member,
              editable: scope.manager && read.data.manager,
            },
          ]
        : [];
    }),
  };
}

/** What a row of the list offers. It is read only while its menu is open. */
export function PersonMenuItems({
  row,
  unlinked,
  busy,
  run,
  onLink,
}: {
  row: PlayerRow;
  /** Discord or the league does not know them yet. */
  unlinked: boolean;
  busy: boolean;
  run: (payload: object) => void;
  onLink: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { personId } = row;
  const ranks = useRanks(personId, [
    ...new Set([...row.teams, ...row.leagueTeams]),
  ]);
  const settable = ranks.teams.filter(
    ({ member, editable }) =>
      editable &&
      !member.inactive &&
      (member.eligible || member.reason === "account"),
  );
  const target = row.links[0]?.ref;
  const team = row.teams[0];
  return (
    <>
      {settable.map(({ team, member }) => {
        const head = ranks.teams.length > 1 ? team.name : "Letter";
        const rank =
          (member.waits ? member.override : member.rank) ??
          member.override ??
          "player";
        return (
          // biome-ignore lint/a11y/useSemanticElements: a menu's items are grouped by role, not by a fieldset.
          <div role="group" aria-label={head} key={team.id}>
            <p className="office-players__menu-head" aria-hidden>
              {head}
            </p>
            {(["player", "alternate", "captain"] as const).map((next) => (
              <MenuItem
                key={next}
                className="office-players__menu-rank"
                role="menuitemradio"
                aria-checked={rank === next}
                disabled={busy}
                onClick={() =>
                  run(rankWrite(team.id, personId as string, next))
                }
              >
                <span>
                  {RANK_NAME[next]}
                  {rank === next && next !== "player" && member.waits && (
                    <small className="office-players__menu-waits">
                      {waitWords(member)}
                    </small>
                  )}
                </span>
                {rank === next && <Check aria-hidden size={16} />}
              </MenuItem>
            ))}
          </div>
        );
      })}
      {unlinked && <MenuItem onClick={onLink}>Link</MenuItem>}
      {(personId || target) && (
        <MenuItem
          disabled={busy}
          onClick={() =>
            run({
              action: "player-ignore",
              subjects: [personId ? `person:${personId}` : `league:${target}`],
              clear: row.status === "ignored",
            })
          }
        >
          {row.status === "ignored" ? "Unhide" : "Hide"}
        </MenuItem>
      )}
      {personId && team && (row.suspended || row.likely) && (
        <MenuItem
          onClick={() =>
            void navigate({
              to: "/suspensions",
              search: scopedSearch(search, guild, {
                team: team,
                player: personId,
              }),
            })
          }
        >
          {row.suspended ? "Suspension" : "Likely suspension"}
        </MenuItem>
      )}
    </>
  );
}

/** One player of the list, beside it. */
export function PersonPane({
  step,
  row,
  state,
  data,
  teams,
  busy,
  error,
  reset,
  run,
  onJoin,
  onClose,
}: {
  row: PlayerRow;
  state?: PeopleState | null;
  data: PlayersView;
  teams: Map<string, TeamRef>;
  busy: boolean;
  error: Error | null;
  reset: () => void;
  run: (payload: object, done?: () => void) => void;
  onJoin: () => void;
  onClose: () => void;
  step?: string;
}) {
  const [intent, setIntent] = useState<Intent>();
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const side = useSide();
  const search = useSearch({ strict: false });
  const person = usePersonProfile(row.discord?.id);
  const [task, setTask] = useState<ProfileTaskKind>();
  const [chosenPart, setPart] = useState<Part>("team");
  const [clearing, setClearing] = useState<{ team: string; rank: string }>();
  const on = [...new Set([...row.teams, ...row.leagueTeams])];
  const ranks = useRanks(row.personId, on.length ? on : [...teams.keys()]);
  const ask = (next?: Intent) => {
    reset();
    setIntent(next);
  };
  const close = () => ask();
  const unlinked = !row.discord;
  useEffect(() => {
    if (step === "link" && unlinked) setIntent({ kind: "account" });
    if (step !== "match" && step !== "keep") return;
    const at = document.querySelector<HTMLElement>(
      step === "match"
        ? '[data-tour="office-match-evidence"]'
        : '.office-person-pane [role="switch"]',
    );
    at?.scrollIntoView({ block: "center" });
    (at?.matches("button, [role=switch]")
      ? at
      : at?.querySelector<HTMLElement>("button, a")
    )?.focus({ preventScroll: true });
  }, [step, unlinked]);
  // The question goes first: one that is still busy would hold the side open.
  const done = () => {
    flushSync(() => setIntent(undefined));
    onClose();
  };
  const stale = error instanceof ApiError && error.field === "matches";
  const confirmProps = { busy, error, disabled: stale, onClose: close };
  const name = playerName(row);
  const playing = playerFacts(row, data.timeZone);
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
    const who = [other.name, player?.number].filter(Boolean).join(" ");
    return [who, player?.team].filter(Boolean).join(", ");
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
      done,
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
      done,
    );
  const decide = (s: Suggestion) => {
    const moving = s.holder || previousLink(s);
    return (
      <>
        <Button
          disabled={busy}
          onClick={() =>
            run({ action: "player-dismiss", items: [item(s)] }, done)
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
      done,
    );
  const moving = intent?.kind === "move" ? intent.suggestion : undefined;
  const replaces = moving && !!(moving.holder || previousLink(moving));
  const stands = intent?.kind;
  if (stands === "league" || stands === "unlink")
    return (
      <>
        <LeaguePane
          row={row}
          teams={teams}
          timeZone={data.timeZone}
          busy={busy}
          onUnlink={(player) => ask({ kind: "unlink", player })}
          onClose={close}
        />
        {intent?.kind === "unlink" && (
          <ConfirmDialog
            {...confirmProps}
            onClose={() => ask({ kind: "league" })}
            title={`${UNLINK_LEAGUE} ${name} from the league?`}
            confirm={UNLINK_LEAGUE}
            cancel="Keep link"
            tone="danger"
            onConfirm={() =>
              run(
                {
                  action: "player-unlink",
                  personId,
                  targetRef: intent.player.ref,
                },
                done,
              )
            }
          >
            <p>{chipText(intent.player)}</p>
          </ConfirmDialog>
        )}
      </>
    );
  if (stands === "history" || stands === "undo")
    return (
      <>
        <HistoryPane
          row={row}
          timeZone={data.timeZone}
          busy={busy}
          onUndo={() => ask({ kind: "undo" })}
          onClose={close}
        />
        {stands === "undo" && row.merge && (
          <ConfirmDialog
            {...confirmProps}
            onClose={() => ask({ kind: "history" })}
            title={undoMergeTitle(row.merge.name || "the account")}
            confirm={UNDO_MERGE}
            cancel="Keep merged"
            onConfirm={() =>
              run(
                {
                  action: "player-account-unlink",
                  discordId: row.merge?.discordId,
                },
                done,
              )
            }
          >
            <p>{undoMergeBody(row.merge.name || "The account")}</p>
          </ConfirmDialog>
        )}
      </>
    );
  // Letters saved for this player: the link step names them, and only a named one takes effect.
  const saved = ranks.teams.filter(
    ({ member }) =>
      !member.inactive && !!member.override && member.override !== "player",
  );
  if (intent?.kind === "merge" && personId)
    return (
      <MergePane
        account={intent.account}
        row={row}
        busy={busy}
        error={error}
        becomes={saved.map(
          ({ team, member }) =>
            `Becomes ${RANK_NAME[member.override as Rank]} of ${team.name}`,
        )}
        onClose={() =>
          ask({ kind: "account", chosen: intent.account.discordId })
        }
        onMerge={(fields) =>
          run(
            {
              action: "player-merge",
              personId,
              discordId: intent.account.discordId,
              fields,
              letters: saved.map(({ team, member }) => ({
                teamId: team.id,
                rank: member.override,
              })),
            },
            // The record joins the account's: the side follows it.
            () => side.replace(`person/${intent.account.discordId}`),
          )
        }
      />
    );
  if (stands === "account" || stands === "link")
    return (
      <>
        <LinkAccountPane
          accounts={accounts}
          initial={intent?.kind === "account" ? intent.chosen : undefined}
          busy={busy}
          onPick={linkAccount}
          onClose={close}
        />
        {linking && target && (
          <ConfirmDialog
            {...confirmProps}
            onClose={() => ask({ kind: "account", chosen: linking.discordId })}
            title={linkAccountTitle(linking.name || "the account", name)}
            confirm="Link"
            cancel="Back"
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
                done,
              )
            }
          >
            <Loses
              lines={[
                ...(replacing ? [linkAccountReplaces(replacing)] : []),
                ...(passOver.length > 0
                  ? [`Passes over ${passOver.join(", ")}.`]
                  : []),
              ]}
            />
          </ConfirmDialog>
        )}
      </>
    );
  if (task)
    return (
      <ProfileTask
        task={task}
        person={person}
        name={name}
        onClose={() => setTask(undefined)}
      />
    );
  const rows = profileRows(person, (next) => {
    reset();
    setTask(next);
  });
  const badges: BadgeState[] = row.suspended
    ? ["suspended"]
    : row.likely
      ? ["likely-suspension"]
      : [];
  // The word the list shows for this person; a suspension has its badge already.
  const said =
    state && state !== "suspended" && state !== "likely"
      ? state === "conflict"
        ? statusWord(row)
        : STATE_WORDS[state]
      : null;
  const facts = [
    { label: "Team", value: membership || "None" },
    ...(row.positions ? [{ label: "Plays", value: row.positions }] : []),
    ...(said || badges.length > 0
      ? [
          {
            label: "Status",
            value: (
              <>
                {said?.word}
                {badges.map((state) => (
                  <StatusBadge key={state} status={state} />
                ))}
              </>
            ),
          },
        ]
      : []),
    ...hollowFacts(person).filter((fact) => fact.label === "Hollow"),
  ];
  const skating = person.sharpening && rows.skates.length > 0;
  const part = chosenPart === "skates" && !skating ? "team" : chosenPart;
  const claim = row.suggestions.some((s) => s.claim);
  const kitTeam = ranks.teams[0]?.team;
  const press = (next: Intent) => (busy ? undefined : () => ask(next));

  const clubSign = (teamId?: string | null, name?: string | null) => {
    const team = teamId ? teams.get(teamId) : undefined;
    return team && <Crest team={emojiCrest(team, name)} size={22} decorative />;
  };
  const suggestionRows = (s: Suggestion): PaneRow[] => [
    {
      key: "match",
      sign: clubSign(s.teamId, s.leagueTeam),
      name: leagueIdentity(row, s) || chipText(s),
      under: [reasons(s.evidence)],
    },
    ...(s.holder
      ? [
          {
            key: "holder",
            sign: <Link2 aria-hidden size={20} />,
            name: "Linked to",
            end: otherPlayer(s.holder),
          },
        ]
      : []),
    ...(s.others.length
      ? [
          {
            key: "others",
            sign: <Users aria-hidden size={20} />,
            name: "Also suggested",
            end: s.others.map(otherPlayer).join(", "),
          },
        ]
      : []),
    ...(previousLink(s)
      ? [
          {
            key: "previous",
            sign: <Replace aria-hidden size={20} />,
            name: "Replaces",
            end: previousLink(s)?.name,
          },
        ]
      : []),
    ...(s.url
      ? [
          {
            key: "profile",
            sign: <ExternalLink aria-hidden size={18} />,
            name: "League profile",
            href: s.url,
          },
        ]
      : []),
  ];

  const letterRows: PaneRow[] = ranks.teams.flatMap(
    ({ team, member, editable }) => {
      const several = ranks.teams.length > 1;
      const label = several ? `Letter, ${team.name}` : "Letter";
      // A letter without an account, or not confirmed since one arrived, waits.
      const waits = member.waits;
      const unlinked = waits && member.reason === "account";
      const rank = ((waits ? member.override : member.rank) ??
        member.override ??
        "player") as Rank;
      const lettered = rank !== "player";
      const set =
        editable &&
        !member.inactive &&
        (member.eligible || member.reason === "account");
      const control = set ? (
        <Segmented
          key={team.id}
          label={label}
          hideLabel
          value={rank}
          disabled={busy}
          options={[
            { value: "player", label: "None" },
            { value: "alternate", label: "Alternate" },
            { value: "captain", label: "Captain" },
          ]}
          onValueChange={(next) =>
            run(rankWrite(team.id, personId as string, next))
          }
        />
      ) : lettered ? (
        RANK_NAME[rank]
      ) : !member.eligible ? (
        member.reason === "account" ? (
          "No Discord account"
        ) : (
          `No ${team.name} role`
        )
      ) : (
        "None"
      );
      // Set by hand with no team role to fall back on; beside a waiting letter "None" clears it.
      const clears = set && !!member.override && !member.fromRoles && !waits;
      const confirms = set && waits && !unlinked;
      const end =
        clears || confirms ? (
          <span key={team.id} className="office-letter">
            {control}
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() =>
                run(
                  rankWrite(
                    team.id,
                    personId as string,
                    confirms ? rank : undefined,
                  ),
                )
              }
            >
              {confirms ? "Confirm" : "Clear letter"}
            </Button>
          </span>
        ) : (
          control
        );
      const out: PaneRow[] = [];
      if (!member.inactive)
        out.push({
          key: `letter:${team.id}`,
          sign: <Shield aria-hidden size={18} />,
          name: label,
          under: waits
            ? [`${RANK_NAME[rank]} ${waitWords(member)}`]
            : undefined,
          end,
        });
      if (editable && showsUseRoles(member) && !member.inactive)
        out.push({
          key: `roles:${team.id}`,
          name: "Use Discord roles",
          under: [`Discord roles say ${RANK_NAME[member.fromRoles as Rank]}`],
          onPress: busy
            ? undefined
            : () => run(rankWrite(team.id, personId as string)),
        });
      return out;
    },
  );
  const former = ranks.teams.filter(
    ({ member }) =>
      member.inactive && !!member.rank && member.rank !== "player",
  );

  const teamRows: PaneRow[] = [
    ...letterRows,
    ...rows.identity,
    ...(personId && (row.status === "not-on-league" || row.keep)
      ? [
          {
            key: "keep",
            sign: <Pin aria-hidden size={18} />,
            name: "Keep on team",
            end: (
              <Switch
                label="Keep on team"
                hideLabel
                checked={row.keep}
                disabled={busy}
                onCheckedChange={() => flag(true)}
              />
            ),
          },
        ]
      : []),
    ...(personId || target
      ? [
          {
            key: "ignore",
            sign:
              row.status === "ignored" ? (
                <Ban aria-hidden size={18} />
              ) : (
                <EyeOff aria-hidden size={18} />
              ),
            name: row.status === "ignored" ? "Unhide" : "Hide",
            onPress: busy ? undefined : () => flag(false),
          },
        ]
      : []),
    ...row.removable.map((team) => ({
      key: `remove:${team.id}`,
      sign: <UserMinus aria-hidden size={18} />,
      name: PLAYER_REMOVE,
      under: row.removable.length > 1 ? [team.name] : undefined,
      danger: true,
      onPress: press({ kind: "remove", team }),
    })),
  ];

  const accountRows: PaneRow[] = [
    ...(discord
      ? [
          {
            key: "discord",
            sign: <MessageCircle aria-hidden size={18} />,
            name: OPEN_IN_DISCORD,
            end: discord.name,
            href: `https://discord.com/users/${discord.id}`,
          },
        ]
      : accounts.length > 0
        ? [
            {
              key: "account",
              sign: <Link2 aria-hidden size={18} />,
              name: "Link account",
              onPress: press({ kind: "account" }),
            },
          ]
        : []),
    ...(row.links.length > 0
      ? [
          {
            key: "league",
            sign: <Trophy aria-hidden size={18} />,
            name: "League",
            end: row.links
              .map((link) => leagueIdentity(row, link) || chipText(link))
              .join(", "),
            onPress: press({ kind: "league" }),
          },
        ]
      : []),
    ...(row.candidates.length > 0
      ? [
          {
            key: "candidates",
            sign: <UserPlus aria-hidden size={18} />,
            name: "Possible matches",
            end: row.candidates.map((item) => item.name).join(", "),
          },
        ]
      : []),
    ...(personId
      ? [
          {
            key: "join",
            sign: <Users aria-hidden size={18} />,
            name: JOIN_RECORDS,
            onPress: busy ? undefined : onJoin,
          },
        ]
      : []),
    ...(hasHistory(row)
      ? [
          {
            key: "history",
            sign: <List aria-hidden size={18} />,
            name: "Record history",
            onPress: press({ kind: "history" }),
          },
        ]
      : []),
  ];

  const parts = [
    { value: "team", label: "Team" },
    ...(skating ? [{ value: "skates", label: "Skates" }] : []),
    { value: "account", label: "Account" },
  ];
  return (
    <>
      <OfficePane
        title={claim ? `${name} wants in` : name}
        onClose={onClose}
        busy={busy}
        unsaved={false}
        refusal={!intent && error ? error.message : undefined}
        className="office-person-pane"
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
        <PersonStyles />
        <PersonCard
          name={name}
          colors={kitTeam && jerseySettings(kitTeam)?.jerseyColors.home}
          number={row.number ?? ""}
          letter={letterOf(ranks.teams)}
          facts={facts}
        />
        {personId && row.teams[0] && (row.suspended || row.likely) && (
          <PaneRows
            label={SUSPENSIONS}
            rows={[
              {
                key: "suspension",
                sign: <ShieldAlert aria-hidden size={20} />,
                name: row.suspended ? "Suspension" : "Likely suspension",
                onPress: () =>
                  void navigate({
                    to: "/suspensions",
                    search: scopedSearch(search, guild, {
                      team: row.teams[0],
                      player: personId,
                    }),
                  }),
              },
            ]}
          />
        )}
        {former.map(({ team, member, editable }) => (
          <div className="office-person-pane__alert" key={team.id}>
            <p>
              Not on {team.name}. Still saved as{" "}
              {RANK_NAME[member.rank as Rank]}
            </p>
            {editable && (
              <Button
                disabled={busy}
                onClick={() => {
                  reset();
                  setClearing({ team: team.id, rank: member.rank ?? "" });
                }}
              >
                Clear letter
              </Button>
            )}
          </div>
        ))}
        {playing.length > 0 && (
          <dl className="roster-facts">
            {playing.map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {row.suggestions.length > 0 && (
          <section data-tour="office-match-evidence">
            <h3 className="office-pane__group">
              {row.suggestions.length === 1
                ? "Suggested link"
                : "Suggested links"}
            </h3>
            {row.suggestions.map((s) => (
              <div key={s.ref}>
                <PaneRows
                  label={leagueIdentity(row, s) || chipText(s)}
                  rows={suggestionRows(s)}
                />
                {!single && (
                  <div className="office-person-pane__decide">{decide(s)}</div>
                )}
              </div>
            ))}
          </section>
        )}
        {(person.data || personId || accountRows.length > 0) && (
          <>
            <Segmented
              label="Part"
              hideLabel
              value={part}
              options={parts}
              onValueChange={(next) => setPart(next as Part)}
            />
            {part === "team" && (
              <>
                {ranks.failed && (
                  <FailedRead
                    strip
                    what="roles"
                    error={ranks.failed.error}
                    retry={() => void ranks.failed?.refetch()}
                  />
                )}
                {/* The rows wait for the roles, so that none moves under a hand. */}
                {ranks.pending || (discord && person.read.isPending) ? (
                  <LoadingRows what="roles" rows={teamRows.length || 2} />
                ) : (
                  <PaneRows label="Team" rows={teamRows} />
                )}
              </>
            )}
            {part === "skates" && (
              <SkatesPart
                person={person}
                rows={rows.skates}
                sharpen={() => setTask("sharpen")}
              />
            )}
            {part === "account" && (
              <PaneRows label="Account" rows={accountRows} />
            )}
          </>
        )}
        {person.read.isError && discord && (
          <FailedRead
            strip
            what="the profile"
            error={person.read.error}
            retry={() => void person.read.refetch()}
          />
        )}
      </OfficePane>
      {intent?.kind === "add" && (
        <ConfirmDialog
          {...confirmProps}
          title={`Add ${name} as a separate player?`}
          confirm="Add as player"
          cancel="Back"
          onConfirm={add}
        >
          <Loses lines={[`Passes over ${passOver.join(", ")}.`]} />
        </ConfirmDialog>
      )}
      {intent?.kind === "remove" && personId && (
        <ConfirmDialog
          {...confirmProps}
          title={removePlayerTitle(name)}
          confirm={PLAYER_REMOVE}
          cancel="Keep player"
          tone="danger"
          onConfirm={() =>
            run(
              { action: "player-remove", personId, teamId: intent.team.id },
              done,
            )
          }
        >
          <strong>{intent.team.name}</strong>
          <p>{REMOVE_PLAYER_NOTE}</p>
        </ConfirmDialog>
      )}
      {moving && (
        <ConfirmDialog
          {...confirmProps}
          title={`${replaces ? "Move" : "Link"} ${chipText(moving)}?`}
          confirm={replaces ? "Move link" : "Confirm"}
          cancel={replaces ? "Keep current" : "Cancel"}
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
                {row.number ? ` ${row.number}` : ""}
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
      {clearing && (
        <ConfirmDialog
          {...confirmProps}
          onClose={() => setClearing(undefined)}
          title={`Clear ${name}'s rank?`}
          confirm="Clear letter"
          cancel="Keep letter"
          tone="danger"
          onConfirm={() =>
            run(rankWrite(clearing.team, personId as string), () =>
              setClearing(undefined),
            )
          }
        >
          {null}
        </ConfirmDialog>
      )}
    </>
  );
}

function SkatesPart({
  person,
  rows,
  sharpen,
}: {
  person: Person;
  rows: readonly PaneRow[];
  sharpen: () => void;
}) {
  return (
    <>
      <PaneRows
        label="Skates"
        rows={[
          {
            key: "sharpen",
            sign: <CircleDot aria-hidden size={18} />,
            name: "Sharpen",
            onPress: sharpen,
          },
          ...rows,
        ]}
      />
      <LabelsRow person={person} />
    </>
  );
}

/** One person beside the People list: their profile, as the office may read it. */
export function ProfilePane({
  discordId,
  onClose,
}: {
  discordId: string;
  onClose: () => void;
}) {
  const person = usePersonProfile(discordId);
  // Teams are told to managers only: anyone else is not told that there is none.
  const { manager } = useWorkspace();
  const [task, setTask] = useState<ProfileTaskKind>();
  const { data, read } = person;
  const profile = data?.profile;
  const name = profile?.name || "Profile";
  if (task)
    return (
      <ProfileTask
        task={task}
        person={person}
        name={name}
        onClose={() => setTask(undefined)}
      />
    );
  const rows = profileRows(person, setTask);
  const team =
    profile?.person.team_override || profile?.team?.name || profile?.team_name;
  return (
    <OfficePane
      title={name}
      onClose={onClose}
      className="office-person-pane"
      footer={
        person.operator && person.sharpening ? (
          <Button variant="primary" onClick={() => setTask("sharpen")}>
            Sharpen
          </Button>
        ) : undefined
      }
    >
      <PersonStyles />
      {read.isPending ? (
        <>
          <PersonCard name="" number="" facts={[]} />
          <LoadingRows what="the profile" />
        </>
      ) : read.isError ? (
        <FailedRead
          what="the profile"
          error={read.error}
          retry={() => void read.refetch()}
        />
      ) : !profile ? (
        <p>Profile unavailable</p>
      ) : (
        <>
          <PersonCard
            name={name}
            number={profile.person.number}
            facts={[
              ...(team || manager
                ? [{ label: "Team", value: team || "None" }]
                : []),
              ...hollowFacts(person),
            ]}
          />
          <PaneRows label="Profile" rows={[...rows.identity, ...rows.skates]} />
          <LabelsRow person={person} />
        </>
      )}
    </OfficePane>
  );
}
