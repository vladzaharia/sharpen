import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  AtSign,
  Bell,
  BellRing,
  ClipboardCheck,
  ClipboardList,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  NumberField,
  Refusal,
  Segmented,
  Switch,
} from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import {
  DEFENSE_PAIRS,
  FORWARD_LINES,
  MESSAGE_CHOICE,
  MESSAGE_FOR,
  OPEN_IN_DISCORD,
  POST_EXAMPLE,
  SKATER_LINES,
} from "../../../src/copy";
import type { ExampleKind } from "../../../src/post-example";
import type { GameSettings } from "../../../src/team/settings";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { Crest, clubCrest, emojiCrest } from "../../brand";
import { ApiError, get, settingsQuery, workspaceKey } from "../../client";
import type { PageData } from "../../settings/data";
import { useFrame } from "../../shell/frame";
import { useLayer } from "../../shell/layers";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { plural, stamp } from "../../team/format";
import { patchOf, reversal, toValues, type Values } from "../../team/messages";
import { Button, ConfirmDialog, Notice, toast } from "../../ui";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import type { FormPart } from "./form";
import { GoesOut, Lanes } from "./message-lanes";
import css from "./messages.css?url";
import { GameName } from "./parts/game-name";
import { Example } from "./post-example";
import { LoadingRows } from "./states";
import { type TeamData, useNextGames } from "./team-data";
import { useTeams } from "./teams-data";

/** The post a choice is about; the rest are about the Who’s in card. */
const KIND_OF: Partial<Record<Key, ExampleKind>> = {
  nudge: "nudge",
  gameday: "reminder",
  roster: "lineup",
};

/** The sign of a message, as the week over the choices shows it. */
const SIGN_OF: Partial<Record<Key, LucideIcon>> = {
  open_days: ClipboardCheck,
  nudge: BellRing,
  gameday: Bell,
  roster: ClipboardList,
};

type Flags = { lineupEnabled?: boolean; matchPositions?: boolean };
type Key = keyof Values;

const span = (minutes: number) =>
  minutes % 1440 === 0
    ? plural(minutes / 1440, "day")
    : minutes % 60 === 0
      ? plural(minutes / 60, "hour")
      : plural(minutes, "minute");

/** "3h" is a choice saved before; it sends what "noon" does. */
const GAMEDAY: Record<string, string> = {
  noon: "90 minutes",
  "3h": "90 minutes",
  off: "Off",
};

/** The word on a choice, and in a line about another team. */
function word(key: Key, value: string) {
  if (key === "open_days") return plural(Number(value), "day");
  if (key === "nudge") return value === "off" ? "Off" : span(Number(value));
  if (key === "gameday") return GAMEDAY[value] ?? value;
  if (key === "roster")
    return value === "hand" ? MESSAGE_CHOICE.lineupHand : span(Number(value));
  if (key === "ping_role") return value === "yes" ? "On" : "Off";
  return value;
}

/** The offered values, with the saved one kept when it is none of them. */
function offered(key: Key, values: string[], current: string) {
  const all = values.includes(current) ? values : [...values, current];
  if (all !== values) all.sort((a, b) => Number(a) - Number(b));
  return all.reverse().map((value) => ({ value, label: word(key, value) }));
}

function choices(settings: GameSettings, flags: Required<Flags>) {
  const now = toValues(settings);
  const nudges = offered(
    "nudge",
    ["1440", "2880", "4320"],
    now.nudge === "off" ? "2880" : now.nudge,
  );
  const rows: {
    key: Key;
    label: string;
    /** Who gets it. */
    who?: string;
    options: { value: string; label: string }[];
  }[] = [
    {
      key: "open_days",
      label: MESSAGE_CHOICE.openDays,
      who: MESSAGE_FOR.openDays,
      options: offered("open_days", ["3", "5", "6", "7"], now.open_days),
    },
    {
      key: "nudge",
      label: MESSAGE_CHOICE.nudge,
      who: MESSAGE_FOR.nudge,
      options: [...nudges, { value: "off", label: "Off" }],
    },
    {
      key: "gameday",
      label: MESSAGE_CHOICE.gameday,
      who: MESSAGE_FOR.gameday,
      options: [now.gameday === "3h" ? "3h" : "noon", "off"].map((value) => ({
        value,
        label: word("gameday", value),
      })),
    },
  ];
  if (!flags.lineupEnabled) return { posts: rows, lineup: [] as typeof rows };
  const hand = { value: "hand", label: word("roster", "hand") };
  rows.push({
    key: "roster",
    label: MESSAGE_CHOICE.lineup,
    who: now.roster === "hand" ? MESSAGE_FOR.lineupByHand : MESSAGE_FOR.lineup,
    options: [
      ...offered(
        "roster",
        ["60", "120", "180", "1440"],
        now.roster === "hand" ? "60" : now.roster,
      ),
      hand,
    ],
  });
  const count = (key: Key, label: string, values: string[]) => ({
    key,
    label,
    options: values.map((value) => ({ value, label: value })),
  });
  const lineup = [
    count("max_lines", flags.matchPositions ? FORWARD_LINES : SKATER_LINES, [
      "1",
      "2",
      "3",
      "4",
    ]),
  ];
  if (flags.matchPositions)
    lineup.push(count("max_pairs", DEFENSE_PAIRS, ["2", "3"]));
  return { posts: rows, lineup };
}

type Save = (
  patch: Record<string, unknown>,
  base: GameSettings,
) => Promise<unknown>;

/** How many must answer: 1 to 40. What is typed and is no such number goes back when it is left. */
function Needed({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState<string>();
  return (
    <NumberField
      label={MESSAGE_CHOICE.minimum}
      hideLabel
      inputMode="numeric"
      min={1}
      max={40}
      required
      disabled={disabled}
      value={typed ?? value}
      onChange={(event) => {
        const next = event.currentTarget.value;
        const count = Number(next);
        const fits = Number.isInteger(count) && count >= 1 && count <= 40;
        setTyped(fits ? undefined : next);
        if (fits) onChange(String(count));
      }}
      onBlur={() => setTyped(undefined)}
    />
  );
}

/** The choices of one team or of the server. Each saves as it is made. */
function Choices({
  settings,
  flags,
  editable,
  note,
  save,
  onTouch,
  part,
  saved = "Messages saved.",
  held,
  underWeek,
  beside,
  seen,
  onLook,
}: {
  settings: GameSettings;
  /** The week over the choices bears their heading for both. */
  underWeek?: boolean;
  /** At the side, where the X already puts a refused pick away. */
  beside?: boolean;
  /** The message whose post stands beside the choices. */
  seen?: ExampleKind;
  /** Shows a message as Discord gets it; without it no post can be seen here. */
  onLook?: (kind: ExampleKind) => void;
  /** What is sent stands on Messages; who plays on Team defaults and a team's Lineups. */
  part?: "posts" | "lineup";
  saved?: string;
  flags?: Flags;
  editable: boolean;
  note: (key: Key) => ReactNode;
  save: Save;
  onTouch?: (key: Key) => void;
  /** Picks wait here for the page's bar instead of saving themselves. */
  held?: {
    draft: Partial<Values>;
    change: (draft: Partial<Values>) => void;
  };
}) {
  // Only what was picked, so that another try never puts back what a colleague changed.
  const [draft, setDraft] = useState<Partial<Values>>();
  const [refusal, setRefusal] = useState<Error>();
  const [busy, setBusy] = useState(false);
  const picks = held ? held.draft : draft;
  const shown: Values = { ...toValues(settings), ...picks };
  const all = {
    lineupEnabled: flags?.lineupEnabled ?? true,
    matchPositions: flags?.matchPositions ?? true,
  };
  const { posts, lineup } = choices(settings, all);

  const put = async (picked: Partial<Values>) => {
    const touched = (Object.keys(picked) as Key[]).at(-1);
    if (touched) onTouch?.(touched);
    if (held) return held.change(picked);
    const patch = patchOf(settings, { ...toValues(settings), ...picked });
    if (!Object.keys(patch).length) {
      setDraft(undefined);
      setRefusal(undefined);
      return;
    }
    setDraft(picked);
    setRefusal(undefined);
    setBusy(true);
    const undo = reversal(settings, patch);
    try {
      await save(patch, settings);
      setDraft(undefined);
      toast(saved, "success", {
        undo: () => {
          void save(undo.patch, undo.base).catch((error: Error) =>
            toast(error.message, "error"),
          );
        },
      });
    } catch (error) {
      setRefusal(error instanceof Error ? error : new Error("Unable to save."));
    } finally {
      setBusy(false);
    }
  };
  const pick = (key: Key) => (value: string) =>
    void put({ ...picks, [key]: value });
  const locked = !editable || busy;
  const row = ({ key, label, who, options }: (typeof posts)[number]) => {
    const Sign = SIGN_OF[key];
    const kind = KIND_OF[key] ?? "card";
    return (
      <div className="office-messages__row" key={key}>
        <span className="office-messages__sign">
          {Sign && <Sign aria-hidden="true" />}
        </span>
        <span className="office-messages__name">
          <strong aria-hidden="true">{label}</strong>
          <small>{who}</small>
        </span>
        <div className="office-messages__when">
          <Segmented
            label={label}
            hideLabel
            value={shown[key]}
            onValueChange={pick(key)}
            disabled={locked}
            options={options}
          />
        </div>
        {onLook && (
          <button
            type="button"
            className="office-messages__look"
            aria-pressed={seen && seen === kind}
            aria-haspopup={seen ? undefined : "dialog"}
            aria-label={`${POST_EXAMPLE.look}: ${label}`}
            onClick={() => onLook(kind)}
          >
            {POST_EXAMPLE.look}
          </button>
        )}
        {note(key)}
      </div>
    );
  };
  // Who plays is a row of the form it stands in.
  const formRow = (
    key: Key,
    label: string,
    shape: "pick" | "number",
    control: ReactNode,
  ) => {
    const was = toValues(settings)[key];
    const changed = shown[key] !== was;
    return (
      <div
        className="office-form__row"
        key={key}
        data-shape={shape}
        data-changed={changed || undefined}
      >
        <span className="office-form__row-name" aria-hidden="true">
          <strong>{label}</strong>
          {changed && (
            <small>
              <span>Was {was}</span>
            </small>
          )}
        </span>
        <div className="office-form__row-control office-messages__count">
          {control}
          {note(key)}
        </div>
      </div>
    );
  };

  return (
    <>
      {refusal && (
        <div className="office-messages__refusal">
          <Refusal error={refusal}>{refusal.message}</Refusal>
          <div className="actions">
            <Button disabled={busy} onClick={() => draft && void put(draft)}>
              Try again
            </Button>
            {!beside && (
              <Button
                variant="quiet"
                onClick={() => {
                  setDraft(undefined);
                  setRefusal(undefined);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}
      {part !== "lineup" && (
        <>
          {/* In the order they go. */}
          <section
            className="office-messages__panel"
            aria-label={MESSAGE_CHOICE.timedGroup}
          >
            {!underWeek && <h2>{MESSAGE_CHOICE.timedGroup}</h2>}
            {posts.map(row)}
            <div className="office-messages__row" data-shape="switch">
              <span className="office-messages__sign">
                <AtSign aria-hidden="true" />
              </span>
              <span className="office-messages__name">
                <strong>{MESSAGE_CHOICE.pingRole}</strong>
              </span>
              <div className="office-messages__when">
                <Switch
                  label={MESSAGE_CHOICE.pingRole}
                  hideLabel
                  checked={shown.ping_role === "yes"}
                  disabled={locked}
                  onCheckedChange={(on) => pick("ping_role")(on ? "yes" : "no")}
                />
              </div>
              {note("ping_role")}
            </div>
          </section>
        </>
      )}
      {part !== "posts" && (
        <section className="office-messages__panel">
          <h2>
            {all.lineupEnabled ? MESSAGE_CHOICE.lineupGroup : "Attendance"}
          </h2>
          {lineup.map(({ key, label, options }) =>
            formRow(
              key,
              label,
              "pick",
              <Segmented
                label={label}
                hideLabel
                value={shown[key]}
                onValueChange={pick(key)}
                disabled={locked}
                options={options}
              />,
            ),
          )}
          {formRow(
            "min_dressed",
            MESSAGE_CHOICE.minimum,
            "number",
            <Needed
              value={shown.min_dressed}
              disabled={locked}
              onChange={pick("min_dressed")}
            />,
          )}
        </section>
      )}
    </>
  );
}

const COLUMN: Partial<Record<Key, keyof GameSettings>> = {
  roster: "roster_publish_minutes",
};
const columnOf = (key: Key) => COLUMN[key] ?? (key as keyof GameSettings);

/** One team's messages, with the next game's times. */
export function TeamMessages({
  data,
  editable,
  kind,
  onTouch,
  onLook,
  channels,
  beside,
}: {
  data: TeamData;
  editable: boolean;
  /** A team's own side, which has an X. */
  beside?: boolean;
  /** With it the post stands beside the choices; a team's own page shows none. */
  kind?: ExampleKind;
  onTouch?: (key: Key) => void;
  onLook?: (kind: ExampleKind) => void;
  channels?: PageData["channels"];
}) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const write = useWrite(guild, data.csrf, "team");
  const { pane } = useFrame();
  const [resetting, setResetting] = useState(false);
  const games = useNextGames(Boolean(data.messages?.next));
  const { messages } = data;
  if (!messages) return null;
  const { settings, defaults, overrides, next } = messages;
  const { id: teamId, name } = data.team;
  const refetch = () =>
    client.invalidateQueries({
      queryKey: [...workspaceKey(guild), "team", teamId],
    });
  const save: Save = async (patch, base) => {
    try {
      await write.mutateAsync({
        action: "settings-team",
        teamId,
        patch,
        base,
      });
    } catch (error) {
      // A refusal for a colleague's change shows what they set.
      await refetch();
      throw error;
    }
    await refetch();
  };
  const reset = () =>
    write.mutate(
      { action: "settings-team", teamId, useDefaults: true },
      {
        onSuccess: async () => {
          await refetch();
          setResetting(false);
          toast("Using defaults.");
        },
      },
    );
  const note = (key: Key) => {
    const own = overrides.includes(columnOf(key));
    const fallback = toValues(defaults)[key];
    return own && fallback !== toValues(settings)[key] ? (
      <p className="office-messages__note">Default {word(key, fallback)}</p>
    ) : null;
  };
  const game = games?.get(teamId);
  const coming = next && (
    <section className="office-messages__panel">
      <h2>
        <Link
          to="/games/$gameId"
          params={{ gameId: next.id }}
          search={scopedSearch({}, guild)}
        >
          <GameName
            at={next.starts_at}
            timeZone={data.timeZone ?? DEFAULT_TIMEZONE}
            opponent={clubCrest({
              name: next.opponent,
              logo: game?.id === next.id ? game.opponentLogo : null,
              color: game?.id === next.id ? game.opponentColor : null,
            })}
            practice={!next.opponent}
            away={game?.id === next.id && game.home === false}
          />
        </Link>
      </h2>
      <ul className="office-messages__times">
        {next.times.map((time) => (
          <li key={time.key}>
            <span>{time.label}</span>
            <span>
              {time.at === null
                ? "After the game"
                : stamp(time.at, Date.now() / 1000, data.timeZone)}
            </span>
            {data.guildId && time.channelId && time.messageId && (
              <a
                className="button"
                href={`https://discord.com/channels/${data.guildId}/${time.channelId}/${time.messageId}`}
                target="_blank"
                rel="noreferrer"
              >
                {OPEN_IN_DISCORD}
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="office-messages">
      <Styles href={css} />
      <Choices
        key={teamId}
        beside={beside}
        settings={settings}
        flags={data}
        part="posts"
        editable={editable}
        note={note}
        save={save}
        onTouch={onTouch}
        seen={pane ? kind : undefined}
        onLook={onLook}
      />
      {kind ? (
        <Example
          rowsOpen
          values={{ example: kind, team: teamId }}
          otherwise={{ example: "card", team: teamId }}
          saved={settings}
          channels={channels}
          out={coming}
        />
      ) : (
        coming
      )}
      {editable && overrides.length > 0 && (
        <Button
          className="office-messages__reset"
          disabled={write.isPending}
          onClick={() => {
            write.reset();
            setResetting(true);
          }}
        >
          Use defaults
        </Button>
      )}
      {editable && resetting && (
        <ConfirmDialog
          title={`Use defaults for ${name}?`}
          confirm="Use defaults"
          cancel="Keep settings"
          busy={write.isPending}
          error={write.error}
          onClose={() => setResetting(false)}
          onConfirm={reset}
        >
          Replaces this team’s message and lineup settings.
        </ConfirmDialog>
      )}
    </div>
  );
}

const teamQuery = (guild: string, teamId: string) => ({
  queryKey: [...workspaceKey(guild), "team", teamId],
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const page = await get<TeamData>("/api/team/team", {
      guild,
      values: { id: teamId },
      signal,
    });
    if (page.team.id !== teamId || (page.guildId && page.guildId !== guild))
      throw new Error("Team unavailable.");
    return page;
  },
});

type ServerData = PageData & { messageDefaults: GameSettings };

/** The server's choices: how they are written, and which teams keep their own. */
function useServerChoices(data: ServerData, pick: (teamId: string) => void) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const write = useWrite(guild, data.csrf, "settings");
  const list = useTeams();
  const teams = list.data?.teams ?? [];
  const pages = useQueries({
    queries: teams.map((team) => teamQuery(guild, team.id)),
  });
  const current = data.messageDefaults;
  const save: Save = async (patch, base) => {
    const refetch = () =>
      client.invalidateQueries({ queryKey: settingsQuery(guild).queryKey });
    try {
      await write.mutateAsync({
        action: "settings-section",
        section: "teams",
        values: { messages: patch },
        base: { messages: base },
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) await refetch();
      throw error;
    }
    await refetch();
    await client.invalidateQueries({
      queryKey: [...workspaceKey(guild), "team"],
    });
  };
  const note = (key: Key) => {
    const column = columnOf(key);
    const differing = pages.flatMap((page) => {
      const messages = page.data?.messages;
      if (!messages?.overrides.includes(column)) return [];
      const own = toValues(messages.settings)[key];
      return own === toValues(current)[key]
        ? []
        : [{ team: page.data?.team, own }];
    });
    return differing.length ? (
      <p className="office-messages__note">
        {differing.map(({ team, own }) => (
          <button
            type="button"
            key={team?.id}
            onClick={() => pick(team?.id ?? "")}
          >
            {team && <Crest team={emojiCrest(team)} size={16} decorative />}
            {team?.name}: {word(key, own)}
          </button>
        ))}
      </p>
    ) : null;
  };
  const { error, reset } = write;
  return { list, teams, pages, save, note, error, reset };
}

/** Lines, pairs and players needed, held for the bar the other team defaults wait for. */
export function LineupDefaults({
  data,
  children,
}: {
  data: ServerData;
  children: (lineup: FormPart) => ReactNode;
}) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const { guild } = useWorkspace();
  const { pages, save, note, error, reset } = useServerChoices(
    data,
    (teamId) => {
      void navigate({
        to: "/teams/$teamId",
        params: { teamId },
        search: scopedSearch(search, guild, {}),
      });
    },
  );
  const [draft, setDraft] = useState<Partial<Values>>({});
  const settings = data.messageDefaults;
  const saved = toValues(settings);
  const diffs = (
    [
      ["max_lines", FORWARD_LINES],
      ["max_pairs", DEFENSE_PAIRS],
      ["min_dressed", MESSAGE_CHOICE.minimum],
    ] as const
  ).flatMap(([key, label]) => {
    const now = draft[key];
    return now === undefined || now === saved[key]
      ? []
      : [{ id: key, field: key, label, was: saved[key], now }];
  });
  return children({
    diffs,
    error,
    reset,
    editable: data.access.manager,
    save: async () => {
      await save(patchOf(settings, { ...saved, ...draft }), settings);
      setDraft({});
    },
    discard: () => {
      setDraft({});
      return () => setDraft(draft);
    },
    body: (busy) => (
      <div className="office-messages office-messages--defaults">
        <Styles href={css} />
        {/* What teams keep is read with them; the choices stand without it. */}
        <Choices
          settings={settings}
          editable={data.access.manager && !busy}
          part="lineup"
          note={pages.some((page) => page.isPending) ? () => null : note}
          save={save}
          held={{
            draft,
            change: (next) => {
              reset();
              setDraft(next);
            },
          }}
        />
      </div>
    ),
  });
}

/** The server's defaults and each team's own messages. */
export function MessagesPage({
  data,
  notice,
}: {
  data: PageData & { messageDefaults: GameSettings };
  notice?: ReactNode;
}) {
  const [chosen, setChosen] = useState("");
  const [kind, setKind] = useState<ExampleKind>("card");
  const touch = (key: Key) => setKind(KIND_OF[key] ?? "card");
  const { pane } = useFrame();
  const sheet = useLayer("details");
  const look = (next: ExampleKind) => {
    setKind(next);
    if (!pane) sheet.show();
  };
  const current = data.messageDefaults;
  const { list, teams, pages, save, note } = useServerChoices(data, setChosen);
  const at = teams.findIndex((team) => team.id === chosen);
  const team = pages[at];
  const loaded = pages.flatMap((page) =>
    page.data?.messages ? [page.data] : [],
  );
  return (
    <Place
      id="office-messages"
      title="Messages"
      paint="snow"
      low
      sign={<Sign of="messages" />}
      wide
    >
      <Styles href={css} />
      {notice}
      {teams.length > 0 && (
        <div className="office-messages__teams">
          <Slab
            views
            label="Team"
            value={at < 0 ? "" : chosen}
            onChange={setChosen}
            options={[
              { value: "", label: "All teams" },
              ...teams.map((item) => ({
                value: item.id,
                label: item.name,
                sign: <Crest team={emojiCrest(item)} size={20} decorative />,
              })),
            ]}
          />
        </div>
      )}
      {list.isPending || pages.some((page) => page.isPending) ? (
        // The teams and what each sends stand above the choices, so they wait for them.
        <LoadingRows what="messages" />
      ) : at < 0 ? (
        <div className="office-messages__all">
          <div className="office-messages__all-body">
            <div className="office-messages">
              {loaded.length > 0 && <Lanes pages={loaded} onPick={setChosen} />}
              <Choices
                key="server"
                settings={current}
                editable={data.access.manager}
                part="posts"
                underWeek={loaded.length > 0}
                note={note}
                save={save}
                onTouch={touch}
                seen={pane ? kind : undefined}
                onLook={look}
              />
            </div>
            <Example
              rowsOpen
              values={{ example: kind }}
              otherwise={{ example: "card" }}
              saved={current}
              channels={data.channels}
              out={
                loaded.some((page) => page.messages?.next) && (
                  <GoesOut pages={loaded} />
                )
              }
            />
          </div>
        </div>
      ) : team?.data?.messages ? (
        <TeamMessages
          key={team.data.team.id}
          data={team.data}
          editable={team.data.manager && team.data.administrator}
          kind={kind}
          onTouch={touch}
          onLook={look}
          channels={data.channels}
        />
      ) : (
        team?.isError && <Notice tone="error">Team unavailable.</Notice>
      )}
    </Place>
  );
}
