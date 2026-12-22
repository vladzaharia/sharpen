import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Crosshair, Phone } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import {
  DUTY_NAMES,
  DUTY_ON_WORDS,
  PHONE_CLEARED_LINE,
  PHONE_NONE,
  PHONE_SAVED_BY,
  POSITION_NAMES,
  RANK_WORDS,
  REMINDER_LEVELS,
  SUB_AT_ANY,
  SUB_REQUEST_WORDS,
  SUB_REQUESTS,
  subAt,
  TEST_DM,
  TEST_DM_SENT,
  testDmWait,
} from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { type Ranking, SKATER_POSITIONS } from "../../../src/team/positions";
import { Crest, clubCrest, LineDiagram } from "../../brand";
import { ApiError } from "../../client";
import { RankEditor } from "../../positions";
import { ProfileFormStyles } from "../../profile-form";
import { PhoneEditor } from "../../profile-phone";
import { playerPaths } from "../../routes";
import { serverNowMs, useSessionClock } from "../../session-clock";
import { Button, Failure, Panel, SelectField, Switch } from "../../ui";
import { useWorkspace } from "../../workspace";
import { AppPreferences } from "../device/app-preferences";
import {
  CREDITS_TAB,
  Credits,
  CreditsRow,
  useCreditTeams,
} from "../hone/credits";
import { RulebookLink } from "../rulebook-link";
import { rememberRun, runKey, storedRun } from "../run";
import { SettingsLayout } from "../settings-layout";
import { meQuery, type PlayerMe, type Read } from "./api";
import { PlayerPage } from "./app";
import { CoachingSettings } from "./coaching-setting";
import {
  PlayerEmpty,
  PlayerLoading,
  playerSearch,
  useProfileWrite,
  useTabletUp,
} from "./shared";
import { SubAvailability } from "./sub-availability";

function PhoneRow({ data }: { data: PlayerMe }) {
  const { guild } = useWorkspace();
  const { write } = useProfileWrite();
  const sheet = !useTabletUp();
  const [editing, setEditing] = useState(false);
  const { phone, phoneSource } = data;
  const by = phoneSource?.by;
  const label = !phone
    ? phoneSource?.refused
      ? PHONE_CLEARED_LINE
      : PHONE_NONE
    : by === "self"
      ? "Saved by you"
      : by
        ? PHONE_SAVED_BY[by]
        : "Number saved";
  return (
    <>
      <ListRow
        lead={<Phone size={21} aria-hidden />}
        name="Phone number"
        meta={label}
        open={
          <button
            type="button"
            aria-label={phone ? "Edit phone number" : "Add phone number"}
            aria-haspopup="dialog"
            onClick={() => setEditing(true)}
          />
        }
      />
      {editing && (
        <PhoneEditor
          guild={guild}
          phone={phone ?? null}
          mine
          title="My phone"
          sheet={sheet}
          onClose={() => setEditing(false)}
          save={async (next) => {
            const result = await write(
              "phone",
              "phone-save",
              { phone: next },
              { waitForRead: true, inlineFailure: true },
            );
            if (!result.ok)
              throw new ApiError(
                result.message,
                result.kind === "failed" ? (result.status ?? 400) : 400,
              );
            result.notify(next ? "Phone saved." : "Phone cleared.");
          }}
        />
      )}
    </>
  );
}

/** Older reads have only the ordered choices. Never append an excluded position. */
function ranking(data: PlayerMe): Ranking | null {
  if (data.ranking !== undefined) return data.ranking;
  if (data.kind === "goalie" || !data.positions.length) return null;
  const choices: Ranking = { C: null, W: null, D: null };
  data.positions.forEach((position, i) => {
    choices[position] = i + 1;
  });
  return choices;
}

function PositionsRow({ data }: { data: PlayerMe }) {
  const { guild } = useWorkspace();
  const { write } = useProfileWrite();
  const sheet = !useTabletUp();
  const [editing, setEditing] = useState(false);
  const ranks = ranking(data);
  const goalie = data.kind === "goalie";
  const first = goalie ? "G" : SKATER_POSITIONS.find((p) => ranks?.[p] === 1);
  const ordered = SKATER_POSITIONS.flatMap((p) => {
    const rank = ranks?.[p];
    return rank ? [{ name: POSITION_NAMES[p], rank }] : [];
  }).sort((a, b) => a.rank - b.rank);
  return (
    <>
      <ListRow
        lead={
          first ? (
            <LineDiagram position={first} />
          ) : (
            <Crosshair size={21} aria-hidden />
          )
        }
        name="Positions"
        meta={
          goalie
            ? POSITION_NAMES.G
            : ordered
                .map(({ name, rank }) => `${name} ${RANK_WORDS[rank - 1]}`)
                .join(" · ") || "No positions set"
        }
        open={
          <button
            type="button"
            aria-label="Edit positions"
            aria-haspopup="dialog"
            onClick={() => setEditing(true)}
          />
        }
      />
      {editing && (
        <RankEditor
          onClose={() => setEditing(false)}
          guild={guild}
          sheet={sheet}
          kind={data.kind}
          ranking={ranks}
          save={async (positions) => {
            const result = await write(
              "positions",
              "settings-save",
              { positions },
              { waitForRead: true, inlineFailure: true },
            );
            if (!result.ok)
              throw new ApiError(
                result.message,
                result.kind === "failed" ? (result.status ?? 400) : 400,
              );
            const first =
              positions.kind === "goalie"
                ? "G"
                : SKATER_POSITIONS.find((p) => positions[p] === 1);
            result.notify(
              first ? `${POSITION_NAMES[first]} first.` : "Positions saved.",
            );
          }}
        />
      )}
    </>
  );
}

/* A choice that changes what someone receives says what, where it is chosen. Each starts on the saved value. */

function Choice<T extends string>({
  name,
  title,
  options,
  value,
  save,
  actions,
  notice,
}: {
  name: string;
  title: string;
  options: { value: T; label: string; words: string }[];
  value: T;
  save: (value: T) => Promise<boolean>;
  actions?: ReactNode;
  notice?: ReactNode;
}) {
  const [picked, setPicked] = useState<T>(value);
  // The server's answer replaces the pick once it has been read back.
  useEffect(() => setPicked(value), [value]);
  const [working, setWorking] = useState(false);
  return (
    <Panel title={title} actions={actions} className="settings-panel">
      {notice}
      <fieldset className="settings-list settings-choice" aria-busy={working}>
        <legend className="sr-only">{title}</legend>
        {options.map((option) => (
          <label key={option.value} className="settings-row settings-pick">
            <input
              type="radio"
              name={name}
              checked={picked === option.value}
              disabled={working && picked !== option.value}
              onChange={async () => {
                const before = picked;
                setPicked(option.value);
                setWorking(true);
                const ok = await save(option.value);
                setWorking(false);
                if (!ok) setPicked(before);
              }}
            />
            <span className="settings-grow">
              <b
                data-tour={
                  name === "reminders" && option.value === "essentials"
                    ? "player-reminders"
                    : name === "sub-requests" && value === option.value
                      ? "player-sub-requests"
                      : undefined
                }
              >
                {option.label}
              </b>
              <span>{option.words}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Panel>
  );
}

const SUB_AT = ["C", "W", "D", "G"] as const;

type Announce = (message: string) => void;

function SubPositionsSection({
  held,
  announce,
}: {
  held: string[];
  announce: Announce;
}) {
  const { busy, write } = useProfileWrite();
  const note = useId();
  const [pending, setPending] = useState<{
    position: string;
    positions: string[];
  } | null>(null);
  // The server treats an empty list as every position, including goalie.
  // Show that scope explicitly and never widen it by turning a switch off.
  const selected = pending?.positions ?? held;
  const on: readonly string[] = selected.length ? selected : SUB_AT;
  const last = on.length === 1;
  const saving = busy === "sub-positions";
  return (
    <Panel
      title="Sub positions"
      className="settings-panel"
      actions={
        on.length === SUB_AT.length || last ? (
          <span className="settings-any" id={note}>
            {last ? "Choose Off to stop requests." : SUB_AT_ANY}
          </span>
        ) : undefined
      }
    >
      <ul className="settings-list">
        {SUB_AT.map((position) => (
          <li key={position}>
            <Switch
              label={POSITION_NAMES[position]}
              checked={on.includes(position)}
              aria-describedby={
                last && on.includes(position) ? note : undefined
              }
              disabled={
                (saving && pending?.position !== position) ||
                (last && on.includes(position))
              }
              pending={saving && pending?.position === position}
              onCheckedChange={async (enabled) => {
                const picks = SUB_AT.filter((p) =>
                  p === position ? enabled : on.includes(p),
                );
                if (!picks.length) return;
                const next = picks.length === SUB_AT.length ? [] : picks;
                setPending({ position, positions: next });
                const outcome = await write(
                  "sub-positions",
                  "settings-save",
                  {
                    subPositions: [...next],
                  },
                  { waitForRead: true },
                );
                setPending(null);
                if (outcome.ok)
                  announce(subAt(next.map((p) => POSITION_NAMES[p])));
              }}
            />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Reminders({
  data,
  announce,
}: {
  data: Read<PlayerMe>;
  announce: Announce;
}) {
  const { isBusy, write } = useProfileWrite();
  const available = data.testDmAvailableAt ?? 0;
  const now = useSessionClock(
    [],
    data.timeZone,
    data.serverClock,
    available * 1000 > serverNowMs(data.serverClock) ? 1 : false,
  );
  const wait = Math.ceil(available - now);
  if (!data.prefs) return null;
  return (
    <Choice
      name="reminders"
      value={data.prefs.reminders}
      title="Discord reminders"
      actions={
        <Button
          data-tour="player-messages"
          disabled={isBusy("test-dm") || wait > 0}
          onClick={async () => {
            const outcome = await write(
              "test-dm",
              "test-dm",
              {},
              { waitForRead: true, recheck: true },
            );
            if (outcome.ok) outcome.notify(TEST_DM_SENT);
          }}
        >
          {TEST_DM}
        </Button>
      }
      notice={wait > 0 && <p className="settings-any">{testDmWait(wait)}</p>}
      options={REMINDER_LEVELS.map((level) => ({
        value: level.value,
        label: level.label,
        words: level.description,
      }))}
      save={async (reminders) => {
        const outcome = await write(
          "reminders",
          "settings-save",
          { reminders },
          { waitForRead: true },
        );
        if (outcome.ok)
          announce(
            `Reminders: ${REMINDER_LEVELS.find((level) => level.value === reminders)?.label.toLowerCase()}.`,
          );
        return outcome.ok;
      }}
    />
  );
}

function Messages({ data }: { data: Read<PlayerMe> }) {
  const { write } = useProfileWrite();
  // The controls already show the saved value. A floating confirmation
  // would cover the next switch at the bottom of a phone screen.
  const [saved, announce] = useState("");
  const prefs = data.prefs;
  if (!prefs) return null;
  return (
    <>
      <Reminders data={data} announce={announce} />
      <div className="sub-settings">
        <span className="sr-only" role="status">
          {saved}
        </span>
        <Choice
          name="sub-requests"
          value={prefs.subRequests}
          title="Sub requests"
          options={(
            Object.keys(SUB_REQUESTS) as (keyof typeof SUB_REQUESTS)[]
          ).map((value) => ({
            value,
            label: SUB_REQUESTS[value],
            words: SUB_REQUEST_WORDS[value],
          }))}
          save={async (subRequests) => {
            const outcome = await write(
              "sub-requests",
              "settings-save",
              { subRequests },
              { waitForRead: true },
            );
            if (outcome.ok)
              announce(
                `Sub requests: ${SUB_REQUESTS[subRequests].toLowerCase()}.`,
              );
            return outcome.ok;
          }}
        />
        {prefs.subRequests !== "off" && (
          <>
            <SubPositionsSection
              held={prefs.subPositions}
              announce={announce}
            />
            <SubAvailability data={data} />
          </>
        )}
      </div>
    </>
  );
}

/* Team opt-ins save independently. */

const DUTIES = Object.keys(DUTY_NAMES) as (keyof typeof DUTY_NAMES)[];

function DutiesSection({
  data,
  selected,
  select,
}: {
  data: PlayerMe;
  selected?: string;
  select: (id: string) => void;
}) {
  const { isBusy, write } = useProfileWrite();
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [saved, announce] = useState("");
  const held = (teamId: string) =>
    data.dutyOptIns.find((row) => row.teamId === teamId)?.duties ?? [];
  const team = data.teams.find((row) => row.id === selected) ?? data.teams[0];
  if (!team) return null;
  const on = (duty: string) =>
    pending[`${team.id}:${duty}`] ?? held(team.id).includes(duty);
  const toggle = async (duty: keyof typeof DUTY_NAMES, next: boolean) => {
    const key = `${team.id}:${duty}`;
    setPending((was) => ({ ...was, [key]: next }));
    const outcome = await write(
      key,
      "duty-opt-in",
      { teamId: team.id, duty, on: next },
      { waitForRead: true },
    );
    if (outcome.ok) {
      const label = multiple
        ? `${team.name} · ${DUTY_NAMES[duty]}`
        : DUTY_NAMES[duty];
      announce(next ? `${label} on. ${DUTY_ON_WORDS}` : `${label} off.`);
    }
    setPending(({ [key]: _gone, ...rest }) => rest);
  };
  const multiple = data.teams.length > 1;
  return (
    <section className="member-preference settings-duties">
      <span className="sr-only" role="status">
        {saved}
      </span>
      <div className="preference-heading">
        <h2>Duties</h2>
        {multiple && (
          <SelectField
            label="Duty team"
            hideLabel
            value={team.id}
            onValueChange={select}
            options={data.teams.map((club) => ({
              value: club.id,
              label: club.name,
              content: (
                <span className="settings-team">
                  <Crest team={clubCrest(club)} size={22} decorative />
                  {club.name}
                </span>
              ),
            }))}
          />
        )}
      </div>
      <p className="settings-any">{DUTY_ON_WORDS}</p>
      <ul className="settings-list">
        {DUTIES.map((duty) => {
          const key = `${team.id}:${duty}`;
          return (
            <li key={key}>
              <Switch
                label={DUTY_NAMES[duty]}
                checked={on(duty)}
                pending={isBusy(key)}
                onCheckedChange={(enabled) => void toggle(duty, enabled)}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Body({ data }: { data: Read<PlayerMe> }) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const key = runKey("player", `duties-${data.personId}`, data.guildId);
  const [remembered] = useState(() => {
    const validTeam = (id: unknown) =>
      data.teams.find((club) => club.id === id)?.id;
    return storedRun(key, validTeam, data.timeZone, data.serverClock);
  });
  const dutyTeam =
    data.teams.find((club) => club.id === search.team)?.id ?? remembered;
  useEffect(() => {
    if (dutyTeam && data.teams.some((club) => club.id === dutyTeam))
      rememberRun(key, dutyTeam, data.timeZone, data.serverClock);
  }, [dutyTeam, key, data.teams, data.timeZone, data.serverClock]);
  return (
    <AppPreferences app="player">
      <section className="trip-stack player-preferences">
        <ProfileFormStyles />
        <h2>Player</h2>
        <RowList
          className="preference-links"
          label="Player"
          cells={{ lead: true, last: true }}
        >
          <PositionsRow data={data} />
          <CoachingSettings data={data} />
          <PhoneRow data={data} />
        </RowList>
      </section>
      <DutiesSection
        data={data}
        selected={dutyTeam}
        select={(team) => {
          void navigate({
            to: ".",
            search: { ...search, tab: "duties", team },
            resetScroll: false,
          });
        }}
      />
      {data.prefs && <Messages data={data} />}
      {data.personId && (
        <CreditsRow
          surface="player"
          personId={data.personId}
          guild={data.guildId}
          teams={data.teams}
          at={dutyTeam}
        />
      )}
    </AppPreferences>
  );
}

/** Their own credits stand on a page of their own, at an address of Settings. */
export function SettingsPage() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { data } = useQuery({ ...meQuery(guild), enabled: false });
  const here = search.tab === CREDITS_TAB && data?.personId ? data : undefined;
  const known = (id: unknown) => here?.teams.find((club) => club.id === id)?.id;
  const team =
    known(search.team) ??
    (here &&
      storedRun(
        runKey("player", `duties-${here.personId}`, guild),
        known,
        here.timeZone,
        here.serverClock,
      )) ??
    here?.teams[0]?.id;
  const scope = {
    surface: "player" as const,
    personId: here?.personId ?? undefined,
    guild,
  };
  const teams = here?.teams ?? [];
  const open = useCreditTeams(
    scope,
    teams.filter(({ id }) => id === team),
  );
  if (!team || !open.length) return <PlayerSettings />;
  return (
    <Credits
      {...scope}
      team={team}
      teams={teams}
      select={(next) =>
        void navigate({
          to: ".",
          search: { ...search, team: next },
          resetScroll: false,
        })
      }
    />
  );
}

function PlayerSettings() {
  const scope = useWorkspace();
  const { guild } = scope;
  const teamOn = moduleOn(scope, "team");
  const me = useQuery({
    ...meQuery(guild),
    enabled: teamOn,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
  });
  return (
    <PlayerPage title="Settings" sign="settings">
      <SettingsLayout tools={teamOn && <RulebookLink />}>
        {!teamOn ? (
          <AppPreferences app="player" />
        ) : me.isPending ? (
          <PlayerLoading rows={3} />
        ) : me.isError ? (
          <>
            <AppPreferences app="player" />
            <Failure error={me.error} retry={() => void me.refetch()} />
          </>
        ) : me.data.personId ? (
          <Body key={`${guild}:${me.data.personId}`} data={me.data} />
        ) : (
          <>
            <AppPreferences app="player" />
            <PlayerEmpty
              action={
                <Link
                  to={playerPaths.profile}
                  search={playerSearch(guild)}
                  className="button button--primary"
                >
                  Open my profile
                </Link>
              }
            >
              No profile yet.
            </PlayerEmpty>
          </>
        )}
      </SettingsLayout>
    </PlayerPage>
  );
}
