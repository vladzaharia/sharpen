import { useQuery } from "@tanstack/react-query";
import { Check, ExternalLink, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { PlayerRow, playersView, Status } from "../../src/team/players";
import { ApiError, get, workspaceKey } from "../client";
import { QueryContent } from "../dashboard";
import { TeamLogo } from "../teams";
import {
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  IconButton,
  PageHeading,
  Panel,
  SelectField,
  Sheet,
  Table,
  type Tone,
  toast,
  when,
} from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import { plural } from "./format";

type View = NonNullable<ReturnType<typeof playersView>> & {
  csrf: string;
  guildId: string;
};
type Suggestion = PlayerRow["suggestions"][number];
type LeaguePlayer = PlayerRow["links"][number];
type TeamRef = View["teams"][number];

const STATUS_BADGE: Record<Status, { label: string; tone: Tone }> = {
  conflict: { label: "Conflict", tone: "error" },
  review: { label: "Review", tone: "warning" },
  "league-only": { label: "League only", tone: "neutral" },
  "not-on-league": { label: "Not on league", tone: "neutral" },
  ignored: { label: "Ignored", tone: "neutral" },
};
const STATUS_OPTIONS = [
  { value: "review", label: "Review" },
  { value: "conflict", label: "Conflict" },
  { value: "league-only", label: "League only" },
  { value: "not-on-league", label: "Not on league" },
  { value: "suspended", label: "Suspended" },
  { value: "likely", label: "Likely suspended" },
  { value: "ignored", label: "Ignored" },
];
const EVIDENCE: Record<string, string> = {
  name: "Name",
  number: "#",
  role: "Role",
  "last-season": "Last season",
};
const reasons = (evidence: string[]) =>
  evidence.map((item) => EVIDENCE[item] ?? item).join(" · ");
const PAGE = 100;

export function PlayersPage() {
  const { guild } = useWorkspace();
  const [team, setTeam] = useState("");
  const [status, setStatus] = useState("");
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team-players", team, status],
    queryFn: ({ signal }) =>
      get<View>("/api/team/players", {
        guild,
        signal,
        values: { team, status },
      }),
    placeholderData: (previous) => previous,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  if (query.isError && query.data === undefined)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return (
    <QueryContent query={query}>
      {(data) => (
        <Players
          data={data}
          team={team}
          setTeam={setTeam}
          status={status}
          setStatus={setStatus}
        />
      )}
    </QueryContent>
  );
}

function Players({
  data,
  team,
  setTeam,
  status,
  setStatus,
}: {
  data: View;
  team: string;
  setTeam: (value: string) => void;
  status: string;
  setStatus: (value: string) => void;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "team");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [page, setPage] = useState(1);
  const teams = useMemo(
    () => new Map(data.teams.map((item) => [item.id, item])),
    [data.teams],
  );
  const needle = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      data.players.filter(
        (row) =>
          !needle ||
          row.name.toLowerCase().includes(needle) ||
          (row.discord?.name ?? "").toLowerCase().includes(needle) ||
          row.number === needle ||
          row.links.some((link) => link.name.toLowerCase().includes(needle)) ||
          row.suggestions.some((s) => s.name.toLowerCase().includes(needle)),
      ),
    [data.players, needle],
  );
  const visible = shown.slice(0, page * PAGE);
  const chosen = data.players.filter(
    (row) => row.personId && selected.has(row.key),
  );
  const run = (payload: object, done?: () => void) =>
    write.mutate(payload, {
      onSuccess: (result) => {
        const message = (result as { message?: string }).message;
        toast(message || "Saved.");
        done?.();
      },
      onError: (error) => toast(error.message, "error"),
    });
  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const openRow = data.players.find((row) => row.key === open);
  const teamName = (id: string) => teams.get(id)?.name ?? "";
  return (
    <>
      <PageHeading title="Players">
        {data.strong.count > 0 && (
          <Button
            variant="primary"
            disabled={write.isPending}
            onClick={() => setConfirming(true)}
          >
            Confirm {plural(data.strong.count, "match")}
          </Button>
        )}
      </PageHeading>
      <div className="game-filters player-filters">
        <SelectField
          label="Team"
          value={team}
          onValueChange={(value) => {
            setTeam(value);
            setPage(1);
          }}
          empty="All teams"
          options={[
            ...data.teams.map((item) => ({
              value: item.id,
              label: item.name,
              content: <TeamName team={item} />,
            })),
            { value: "none", label: "No team" },
          ]}
          renderValue={(value) => {
            const picked = teams.get(value);
            if (picked) return <TeamName team={picked} />;
            return <span>{value === "none" ? "No team" : "All teams"}</span>;
          }}
        />
        <SelectField
          label="Status"
          value={status}
          onValueChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          empty="All"
          options={STATUS_OPTIONS}
        />
        <Field label="Search">
          <input
            type="search"
            placeholder="Name or number"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </Field>
      </div>
      <Panel>
        {chosen.length > 0 && (
          <div className="selection-bar">
            <strong>{chosen.length} selected</strong>
            {data.manager && (
              <Button
                variant="quiet"
                disabled={write.isPending}
                onClick={() =>
                  run(
                    {
                      action: "player-ignore",
                      subjects: chosen.map((row) => `person:${row.personId}`),
                    },
                    () => setSelected(new Set()),
                  )
                }
              >
                Ignore
              </Button>
            )}
            <Button
              disabled={write.isPending}
              onClick={() =>
                run(
                  {
                    action: "player-dismiss",
                    items: chosen.map((row) => ({ personId: row.personId })),
                  },
                  () => setSelected(new Set()),
                )
              }
            >
              Dismiss
            </Button>
            <Button
              variant="primary"
              disabled={write.isPending}
              onClick={() =>
                run(
                  {
                    action: "player-link",
                    items: chosen.map((row) => ({ personId: row.personId })),
                  },
                  () => setSelected(new Set()),
                )
              }
            >
              Confirm
            </Button>
          </div>
        )}
        <Table
          label="Players"
          wide
          widths={["24%", "7%", "31%", "14%", "12%", "12%"]}
          headers={[
            "Player",
            "#",
            "League player",
            "Team",
            "Positions",
            "Status",
          ]}
          numeric={[1]}
          empty="No players."
          rows={visible.map((row) => ({
            key: row.key,
            cells: [
              <PlayerCell
                key="player"
                row={row}
                checked={selected.has(row.key)}
                onToggle={() => toggle(row.key)}
                onOpen={() => setOpen(row.key)}
              />,
              row.number ? (
                <span className="jersey-pill" key="number">
                  {row.number}
                </span>
              ) : null,
              <LeagueCell
                key="league"
                row={row}
                teams={teams}
                busy={write.isPending}
                onOpen={() => setOpen(row.key)}
                onAccept={(s) =>
                  run({
                    action: "player-link",
                    items: [{ personId: row.personId, targetRef: s.ref }],
                  })
                }
                onDismiss={(s) =>
                  run({
                    action: "player-dismiss",
                    items: [{ personId: row.personId, targetRef: s.ref }],
                  })
                }
              />,
              [...new Set([...row.teams, ...row.leagueTeams])]
                .map(teamName)
                .filter(Boolean)
                .join(", "),
              row.positions ? (
                row.positions
              ) : row.personId ? (
                <span className="muted" key="positions">
                  Not ranked
                </span>
              ) : null,
              row.status ? (
                <Badge key="status" tone={STATUS_BADGE[row.status].tone}>
                  {STATUS_BADGE[row.status].label}
                </Badge>
              ) : null,
            ],
          }))}
        />
        {shown.length > visible.length && (
          <div className="actions table-more">
            <Button onClick={() => setPage(page + 1)}>Show more</Button>
          </div>
        )}
      </Panel>
      {confirming && (
        <ConfirmDialog
          title={`Confirm ${plural(data.strong.count, "match")}?`}
          confirm="Confirm"
          busy={write.isPending}
          error={write.error}
          onClose={() => setConfirming(false)}
          onConfirm={() =>
            run({ action: "player-confirm-strong" }, () => setConfirming(false))
          }
        >
          <p>
            {data.strong.teams
              .map((item) => `${item.name} ${item.count}`)
              .join(" · ")}
          </p>
        </ConfirmDialog>
      )}
      {openRow && (
        <PlayerSheet
          row={openRow}
          data={data}
          teams={teams}
          busy={write.isPending}
          run={run}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function TeamName({ team }: { team: TeamRef }) {
  return (
    <span className="logo-name">
      <TeamLogo id={team.logo_emoji_id} size={20} />
      {team.name}
    </span>
  );
}

function PlayerCell({
  row,
  checked,
  onToggle,
  onOpen,
}: {
  row: PlayerRow;
  checked: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const name = row.name || row.discord?.name || "Player";
  return (
    <span className="row-select">
      {row.personId ? (
        <input
          type="checkbox"
          aria-label={`Select ${name}`}
          checked={checked}
          onChange={onToggle}
        />
      ) : (
        <span className="row-select-gap" />
      )}
      <button type="button" className="link-value" onClick={onOpen}>
        {row.discord && (
          <Avatar
            name={name}
            src={
              row.discord.avatar
                ? `/avatars/${row.discord.id}/${row.discord.avatar}.png`
                : undefined
            }
          />
        )}
        <span className="record-label">
          <strong>{name}</strong>
          {row.discord?.name && <span>@{row.discord.name}</span>}
        </span>
      </button>
    </span>
  );
}

function chipText(
  player: Pick<LeaguePlayer, "name" | "number" | "leagueTeam">,
) {
  return [
    [player.name, player.number ? `#${player.number}` : ""]
      .filter(Boolean)
      .join(" "),
    player.leagueTeam ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function LeagueCell({
  row,
  teams,
  busy,
  onOpen,
  onAccept,
  onDismiss,
}: {
  row: PlayerRow;
  teams: Map<string, TeamRef>;
  busy: boolean;
  onOpen: () => void;
  onAccept: (s: Suggestion) => void;
  onDismiss: (s: Suggestion) => void;
}) {
  if (row.links.length)
    return (
      <span className="link-cell">
        {row.links.map((link) => (
          <button
            type="button"
            key={link.ref}
            className="link-value"
            onClick={onOpen}
          >
            <TeamLogo
              id={link.teamId ? teams.get(link.teamId)?.logo_emoji_id : null}
              size={20}
            />
            <span>{chipText(link)}</span>
          </button>
        ))}
      </span>
    );
  if (!row.suggestions.length) return <span className="muted">None</span>;
  return (
    <span className="link-cell">
      {row.suggestions.map((s) => (
        <span className="link-suggestion" key={s.ref}>
          <button
            type="button"
            className="link-chip link-chip--suggested link-value"
            onClick={onOpen}
          >
            <TeamLogo
              id={s.teamId ? teams.get(s.teamId)?.logo_emoji_id : null}
              size={20}
            />
            {chipText(s)}
          </button>
          <span className="note">{reasons(s.evidence)}</span>
          {!s.holder && (
            <span className="link-suggestion-actions">
              <IconButton
                variant="quiet"
                label="Accept"
                disabled={busy}
                onClick={() => onAccept(s)}
              >
                <Check size={16} aria-hidden />
              </IconButton>
              <IconButton
                variant="quiet"
                label="Dismiss"
                disabled={busy}
                onClick={() => onDismiss(s)}
              >
                <X size={16} aria-hidden />
              </IconButton>
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

function PlayerSheet({
  row,
  data,
  teams,
  busy,
  run,
  onClose,
}: {
  row: PlayerRow;
  data: View;
  teams: Map<string, TeamRef>;
  busy: boolean;
  run: (payload: object, done?: () => void) => void;
  onClose: () => void;
}) {
  const [moving, setMoving] = useState<Suggestion | null>(null);
  const name = row.name || row.discord?.name || "Player";
  const personId = row.personId;
  const leagueOnly = !personId;
  const target = row.links[0]?.ref;
  return (
    <Sheet title={name} onClose={onClose} busy={busy}>
      {row.status && (
        <div className="actions">
          <Badge tone={STATUS_BADGE[row.status].tone}>
            {STATUS_BADGE[row.status].label}
          </Badge>
          {row.suspended && <Badge tone="warning">Suspended</Badge>}
        </div>
      )}
      {row.links.map((link) => (
        <div className="history-row" key={link.ref}>
          <span className="logo-name">
            <TeamLogo
              id={link.teamId ? teams.get(link.teamId)?.logo_emoji_id : null}
              size={20}
            />
            {chipText(link)}
          </span>
          <span className="actions">
            {link.url && (
              <a
                className="button button--quiet"
                href={link.url}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={16} aria-hidden />
                League profile
              </a>
            )}
            {data.manager && personId && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() =>
                  run(
                    { action: "player-unlink", personId, targetRef: link.ref },
                    onClose,
                  )
                }
              >
                Unlink
              </Button>
            )}
          </span>
        </div>
      ))}
      {row.suggestions.map((s) => (
        <div className="history-row" key={s.ref}>
          <span className="record-label">
            <strong className="logo-name">
              <TeamLogo
                id={s.teamId ? teams.get(s.teamId)?.logo_emoji_id : null}
                size={20}
              />
              {chipText(s)}
            </strong>
            <span>
              {[
                reasons(s.evidence),
                s.claim ? "Claimed" : "",
                s.holder ? `Linked to ${s.holder.name}` : "",
                ...s.others.map((other) => `Also ${other.name}`),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <span className="actions">
            {s.url && (
              <a
                className="button button--quiet"
                href={s.url}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={16} aria-hidden />
                League profile
              </a>
            )}
            <Button
              disabled={busy}
              onClick={() =>
                run({
                  action: "player-dismiss",
                  items: [{ personId, targetRef: s.ref }],
                })
              }
            >
              Dismiss
            </Button>
            {s.holder ? (
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => setMoving(s)}
              >
                Move link
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={busy}
                onClick={() =>
                  run(
                    {
                      action: "player-link",
                      items: [{ personId, targetRef: s.ref }],
                    },
                    onClose,
                  )
                }
              >
                Confirm
              </Button>
            )}
          </span>
        </div>
      ))}
      {leagueOnly && target && (
        <div className="actions">
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              run({ action: "player-add", targetRef: target }, onClose)
            }
          >
            Create profile
          </Button>
          {data.manager && (
            <Button
              variant="quiet"
              disabled={busy}
              onClick={() =>
                run(
                  {
                    action: "player-ignore",
                    subjects: [`league:${target}`],
                    clear: row.status === "ignored",
                  },
                  onClose,
                )
              }
            >
              {row.status === "ignored" ? "Stop ignoring" : "Ignore"}
            </Button>
          )}
        </div>
      )}
      {personId && data.manager && (
        <div className="actions">
          {row.discord && (
            <a
              className="button button--secondary"
              href={`https://discord.com/users/${row.discord.id}`}
              target="_blank"
              rel="noreferrer"
            >
              Open in Discord
            </a>
          )}
          {row.status === "not-on-league" || row.keep ? (
            <Button
              disabled={busy}
              onClick={() =>
                run(
                  {
                    action: "player-ignore",
                    subjects: [`person:${personId}`],
                    flag: "non-league",
                    clear: row.keep,
                  },
                  onClose,
                )
              }
            >
              {row.keep ? "Stop keeping" : "Keep"}
            </Button>
          ) : null}
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() =>
              run(
                {
                  action: "player-ignore",
                  subjects: [`person:${personId}`],
                  clear: row.status === "ignored",
                },
                onClose,
              )
            }
          >
            {row.status === "ignored" ? "Stop ignoring" : "Ignore"}
          </Button>
        </div>
      )}
      {row.positions && (
        <p>
          <span className="muted">Positions</span> {row.positions}
        </p>
      )}
      {row.history.length > 0 ? (
        <div className="record-list">
          {row.history.map((item) => (
            <div className="history-row" key={`${item.at}-${item.after}`}>
              <span>{item.after ? "Linked" : "Unlinked"}</span>
              <span className="muted">{when(item.at / 1000)}</span>
            </div>
          ))}
        </div>
      ) : (
        personId &&
        !row.links.length &&
        !row.suggestions.length && <Empty>No league player.</Empty>
      )}
      {moving && (
        <ConfirmDialog
          title={`Move ${chipText(moving)}?`}
          confirm="Move link"
          cancel="Keep current"
          tone="danger"
          busy={busy}
          onClose={() => setMoving(null)}
          onConfirm={() =>
            run(
              {
                action: "player-link",
                items: [{ personId, targetRef: moving.ref }],
                move: true,
              },
              () => {
                setMoving(null);
                onClose();
              },
            )
          }
        >
          <p>Unlinks {moving.holder?.name}.</p>
        </ConfirmDialog>
      )}
    </Sheet>
  );
}
