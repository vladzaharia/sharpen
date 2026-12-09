import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, RotateCw, Search } from "lucide-react";
import { type FormEvent, useState } from "react";
import { playerHollow } from "../src/hollows";
import {
  type Directory,
  directoryQuery,
  type ProfileContext,
  profileQuery,
} from "./client";
import { QueryContent } from "./dashboard";
import { HollowReadout, Identity, SharpenForm } from "./player";
import {
  Badge,
  Button,
  Empty,
  Field,
  formData,
  HollowSelect,
  HollowValue,
  Modal,
  Notice,
  Options,
  PageHeading,
  Panel,
  toast,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

export function People() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const q = search.q || "";
  const offset = Math.max(0, Number(search.offset) || 0);
  return (
    <>
      <PageHeading title="People" />
      <QueryContent query={useQuery(directoryQuery(guild, q, offset))}>
        {(data) => <PeopleList data={data} q={q} offset={offset} />}
      </QueryContent>
    </>
  );
}

function PeopleList({
  data,
  q,
  offset,
}: {
  data: Directory;
  q: string;
  offset: number;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const write = useWrite(guild, data.csrf, true);
  const synced = data.sync?.completedAt
    ? `Synced ${when(data.sync.completedAt / 1000, data.timeZone)}`
    : undefined;
  const sync = () =>
    write.mutate(
      { action: "sync-members" },
      {
        onSuccess: () => toast("Member sync queued."),
        onError: (error) => toast(error.message, "error"),
      },
    );
  const nextSearch = (query: string, next = 0) =>
    scopedSearch(search, guild, {
      q: query || undefined,
      offset: next ? String(next) : undefined,
    });
  return (
    <Panel
      title="Directory"
      actions={
        <Button
          disabled={write.isPending}
          title={synced}
          onClick={() => sync()}
        >
          <RotateCw size={16} aria-hidden /> Sync members
        </Button>
      }
    >
      <div className="stack">
        <search>
          <form
            key={q}
            className="search-row"
            onSubmit={(e) => {
              const value = String(formData(e).get("q") ?? "").trim();
              void navigate({ to: "/profiles", search: nextSearch(value) });
            }}
          >
            <input
              type="search"
              name="q"
              aria-label="Search people"
              placeholder="Name, number, or team"
              defaultValue={q}
              maxLength={100}
            />
            <Button type="submit" aria-label="Search">
              <Search size={18} aria-hidden />
            </Button>
          </form>
        </search>
        {data.sync?.error && <Notice tone="warning">{data.sync.error}</Notice>}
        {data.profiles.length === 0 && (
          <Empty
            action={
              q ? (
                <Link
                  className="button button--secondary"
                  to="/profiles"
                  search={nextSearch("")}
                >
                  Clear search
                </Link>
              ) : (
                <Button disabled={write.isPending} onClick={() => sync()}>
                  <RotateCw size={16} aria-hidden /> Sync members
                </Button>
              )
            }
          >
            {q ? "No matching players." : "No players yet."}
          </Empty>
        )}
        <div className="record-list">
          {data.profiles.map((profile) => (
            <Link
              key={profile.discord_id}
              to="/profile"
              search={scopedSearch(search, guild, { id: profile.discord_id })}
              className="record record--link"
            >
              <Identity profile={profile} />
              <HollowValue id={playerHollow(profile)} catalog={data.hollows} />
              {!profile.registered_at && <Badge>Unregistered</Badge>}
              <ChevronRight size={17} aria-hidden />
            </Link>
          ))}
        </div>
        <div className="actions pagination">
          {offset > 0 && (
            <Link
              className="button button--secondary"
              to="/profiles"
              search={nextSearch(q, offset - 100)}
            >
              Previous
            </Link>
          )}
          {data.profiles.length === 100 && offset + 100 < data.total && (
            <Link
              className="button button--secondary"
              to="/profiles"
              search={nextSearch(q, offset + 100)}
            >
              Next
            </Link>
          )}
        </div>
      </div>
    </Panel>
  );
}

export function PlayerProfile({
  selfOnly = false,
}: {
  selfOnly?: boolean;
} = {}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const id = selfOnly ? undefined : search.id;
  return (
    <QueryContent query={useQuery(profileQuery(guild, id))}>
      {(data) => (
        <ProfileView key={data.profile.discord_id} data={data} self={!id} />
      )}
    </QueryContent>
  );
}

function ProfileView({ data, self }: { data: ProfileContext; self: boolean }) {
  const { profile, guildId, hollows } = data;
  const search = useSearch({ strict: false });
  const [mode, setMode] = useState<"edit" | "hollow" | "sharpen">();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const done = (message: string) => {
    setNotice(message);
    setMode(undefined);
  };
  return (
    <>
      <PageHeading title={self ? "My Profile" : "Player profile"}>
        {self && data.operator && (
          <Link
            className="button button--secondary desktop-only"
            to="/dashboard"
            search={scopedSearch(search, guildId)}
          >
            Dashboard
          </Link>
        )}
        {data.operator && (
          <Link
            className="button button--secondary desktop-only"
            to="/labels"
            search={scopedSearch(search, guildId, { id: profile.discord_id })}
          >
            Labels
          </Link>
        )}
        <Button onClick={() => setMode("edit")}>
          {profile.registered_at ? "Edit profile" : "Set up profile"}
        </Button>
      </PageHeading>
      {notice && <Notice tone="success">{notice}</Notice>}
      <Panel className="profile-summary">
        <Identity profile={profile} />
        <div className="profile-hollows">
          <HollowReadout profile={profile} catalog={hollows} />
          <Button
            variant="primary"
            onClick={() => setMode(profile.registered_at ? "hollow" : "edit")}
          >
            Change hollow
          </Button>
        </div>
        {profile.preferred_hollow &&
          profile.current_hollow &&
          profile.preferred_hollow !== profile.current_hollow && (
            <Notice tone="warning">
              Hollow change on next sharpening · 10 passes per blade
            </Notice>
          )}
      </Panel>
      <div className="panel-grid">
        <Panel title="Reservations">
          {!profile.reservations.length && <Empty>No reservations.</Empty>}
          <div className="record-list">
            {profile.reservations.map((r) => (
              <div className="record" key={`${r.session_id}:${r.slot}`}>
                <span className="record-label">
                  <strong>{r.description}</strong>
                  <span>{when(r.starts_at, data.timeZone)}</span>
                </span>
                <span className="actions">
                  <HollowValue id={r.hollow_id} catalog={hollows} />
                  {r.actual_hollow_id && r.actual_hollow_id !== r.hollow_id && (
                    <>
                      <span aria-hidden>→</span>
                      <HollowValue id={r.actual_hollow_id} catalog={hollows} />
                    </>
                  )}
                </span>
                <Badge
                  tone={
                    r.completed_at
                      ? "success"
                      : r.hollow_change
                        ? "warning"
                        : "neutral"
                  }
                >
                  {r.outcome === "not-sharpened"
                    ? "Not sharpened"
                    : r.completed_at
                      ? "Complete"
                      : r.cancelled
                        ? "Cancelled"
                        : (r.session_starts_at ?? r.starts_at) <=
                            Date.now() / 1000
                          ? "Session complete"
                          : r.hollow_change
                            ? "10 passes"
                            : "Reserved"}
                </Badge>
              </div>
            ))}
          </div>
        </Panel>
        <Panel
          title="Sharpening history"
          actions={
            data.operator && (
              <Button onClick={() => setMode("sharpen")}>Sharpen</Button>
            )
          }
        >
          {profile.used_hollows.length > 0 && (
            <div className="actions history-hollows">
              {profile.used_hollows.map((use) => (
                <Badge key={use.hollow_id}>
                  <HollowValue id={use.hollow_id} catalog={hollows} /> ·{" "}
                  {use.completed}
                </Badge>
              ))}
            </div>
          )}
          {!profile.history.length && <Empty>No sharpenings.</Empty>}
          <div className="record-list">
            {profile.history.map((event, i) => (
              <div className="record" key={event.id ?? i}>
                <span className="record-label">
                  <strong>{event.description}</strong>
                  <span>{when(event.created_at / 1000, data.timeZone)}</span>
                </span>
                <HollowValue id={event.hollow_id} catalog={hollows} />
                {event.cycles ? <Badge>{event.cycles} cycles</Badge> : null}
              </div>
            ))}
          </div>
        </Panel>
      </div>
      {mode === "edit" && (
        <EditProfile
          data={data}
          onClose={() => setMode(undefined)}
          onSaved={done}
        />
      )}
      {mode === "hollow" && (
        <Preference
          data={data}
          onClose={() => setMode(undefined)}
          onSaved={done}
        />
      )}
      {mode === "sharpen" && (
        <Modal title="Sharpen" onClose={() => setMode(undefined)} busy={busy}>
          <SharpenForm context={data} onSaved={done} busyChange={setBusy} />
        </Modal>
      )}
    </>
  );
}

function EditProfile({
  data,
  onClose,
  onSaved,
}: {
  data: ProfileContext;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { profile, guildId, teams, hollows } = data;
  const [preferred, setPreferred] = useState(playerHollow(profile) || "");
  const [team, setTeam] = useState(profile.team?.id || "");
  const write = useWrite(guildId, data.csrf, true);
  async function save(event: FormEvent<HTMLFormElement>) {
    const fields = formData(event);
    try {
      await write.mutateAsync({
        action: "profile-save",
        profileId: profile.discord_id,
        name: fields.get("name"),
        number: fields.get("number"),
        team:
          teams.find((t) => t.id === team)?.name ||
          fields.get("teamOverride") ||
          "Independent",
        preferredHollow: profile.registered_at ? undefined : preferred,
      });
      onSaved("Profile saved.");
    } catch {}
  }
  return (
    <Modal
      title={profile.registered_at ? "Edit profile" : "Set up profile"}
      onClose={onClose}
      busy={write.isPending}
    >
      <form className="stack" onSubmit={(e) => void save(e)}>
        <Field label="Name">
          <input
            name="name"
            defaultValue={profile.person.name || profile.discord_name}
            maxLength={80}
            required
          />
        </Field>
        <div className="form-grid">
          <Field label="Jersey number">
            <input
              name="number"
              defaultValue={profile.person.number}
              inputMode="numeric"
              pattern="[0-9]{1,2}"
              maxLength={2}
              required
            />
          </Field>
          <Field label="Team">
            <Options
              options={teams}
              value={team}
              onChange={(e) => setTeam(e.target.value)}
              empty="Independent / custom"
            />
          </Field>
        </div>
        <Field label="Custom team name">
          <input
            name="teamOverride"
            defaultValue={profile.person.team_override}
            maxLength={80}
          />
        </Field>
        {!profile.registered_at && (
          <HollowSelect
            label="Hollow"
            catalog={hollows}
            value={preferred}
            onChange={setPreferred}
            empty="Not set"
          />
        )}
        {write.error && <Notice tone="error">{write.error.message}</Notice>}
        <Button variant="primary" type="submit" disabled={write.isPending}>
          Save profile
        </Button>
      </form>
    </Modal>
  );
}

function Preference({
  data,
  onClose,
  onSaved,
}: {
  data: ProfileContext;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { profile, guildId, hollows } = data;
  const savedHollow = playerHollow(profile) || "";
  const [preferred, setPreferred] = useState(savedHollow);
  const write = useWrite(guildId, data.csrf, true);
  const quick = [
    ...new Set(
      [
        savedHollow,
        ...profile.used_hollows.map((h) => h.hollow_id),
        "radius-1_2",
        "radius-5_8",
        "fire-1_2",
      ].filter(
        (id): id is string => Boolean(id) && hollows.some((h) => h.id === id),
      ),
    ),
  ].slice(0, 6);
  async function save(event: FormEvent<HTMLFormElement>) {
    formData(event);
    try {
      await write.mutateAsync({
        action: "profile-preference",
        profileId: profile.discord_id,
        preferredHollow: preferred,
      });
      onSaved("Hollow preference saved.");
    } catch {}
  }
  return (
    <Modal title="Change hollow" onClose={onClose} busy={write.isPending}>
      <form className="stack" onSubmit={(e) => void save(e)}>
        <fieldset className="quick-hollows">
          <legend>Quick picks</legend>
          {quick.map((id) => (
            <label className="quick-hollow" key={id}>
              <input
                type="radio"
                name="quick"
                checked={preferred === id}
                onChange={() => setPreferred(id)}
              />
              <HollowValue id={id} catalog={hollows} />
            </label>
          ))}
        </fieldset>
        <details>
          <summary>
            All hollows <ChevronDown size={17} aria-hidden />
          </summary>
          <div className="disclosure-body">
            <HollowSelect
              label="Hollow"
              catalog={hollows}
              value={preferred}
              onChange={setPreferred}
              required
            />
          </div>
        </details>
        {preferred &&
          profile.current_hollow &&
          preferred !== profile.current_hollow && (
            <Notice tone="warning">
              Next sharpening · 10 passes per blade
            </Notice>
          )}
        {write.error && <Notice tone="error">{write.error.message}</Notice>}
        <Button
          variant="primary"
          type="submit"
          disabled={write.isPending || !preferred || preferred === savedHollow}
        >
          Save hollow
        </Button>
      </form>
    </Modal>
  );
}
