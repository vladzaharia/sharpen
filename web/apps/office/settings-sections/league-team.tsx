import { Link2 } from "lucide-react";
import { useId, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Field,
  Form,
  SelectField,
  toast,
} from "../../../../packages/ui/src";
import {
  CAL_LINK,
  CAL_LINK_FAILED,
  CAL_LINK_REFUSED,
  CAL_LINK_SEEN,
  CAL_REPLACE,
  CAL_ZONE,
  CAL_ZONE_SAVED,
  LEAGUE_FIELD,
  LEAGUE_NONE,
  LEAGUE_RECEIVES,
  LEAGUE_SAVE,
  LEAGUE_SAVED,
  LEAGUE_STOP,
  LEAGUE_STOP_EFFECT,
  LEAGUE_STOPPED,
  LEAGUE_TEAM_LINK,
  leagueStopTitle,
} from "../../../../src/copy";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { ZONES } from "../../../settings/fields";
import { useWrite } from "../../../use-write";
import { useWorkspace } from "../../../workspace";
import { OfficePane } from "../parts/office-pane";
import { type LeagueSources, type LeagueTeam, sourceName } from "./league-data";
import { RinkSchedules } from "./rink";

/** What the field itself says of a link that cannot be sent. */
const linkFault = (value: string, required: boolean) =>
  !value
    ? required
      ? "Paste the link."
      : ""
    : URL.canParse(value)
      ? ""
      : CAL_LINK_REFUSED.link;

/** One team's league: the choice, its link, its calendar, its rink schedule, and stopping. */
export function TeamLeague({
  team,
  data,
  onClose,
}: {
  team: LeagueTeam;
  data: LeagueSources;
  onClose: () => void;
}) {
  const { guild, administrator } = useWorkspace();
  const form = useId();
  const write = useWrite(guild, data.csrf, "league-source");
  const linkWrite = useWrite(guild, data.csrf, "league-link");
  const zoneWrite = useWrite(guild, data.csrf, "league-link");
  const initial = team.inherited ? "default" : team.source;
  const [selection, setSource] = useState(initial);
  const fallback = data.serverDefault?.choice ?? "none";
  const source = selection === "default" ? fallback : selection;
  const [url, setUrl] = useState("");
  const [stopping, setStopping] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const linking = source !== "none";
  const changed = selection !== initial;
  // The calendar is offered to an administrator on a server that may use it, and to a team that already has it.
  const calendar = data.linkSource;
  const mayLink = administrator && !!data.links;
  const onCalendar = !!calendar && source === calendar.id;
  const held = data.links?.find((link) => link.teamId === team.id);
  const [chosenZone, setZone] = useState(held?.zone ?? "");
  // The zone the calendar is read in: the saved one, else the one that will apply.
  const zone = chosenZone || held?.zone || DEFAULT_TIMEZONE;
  const editing = onCalendar && mayLink && (!held || replacing);
  const busy = write.isPending || linkWrite.isPending || zoneWrite.isPending;
  const dirty = changed || !!url.trim() || replacing;
  const teamLink = linking && !onCalendar;
  const linkRequired = selection !== "default" && !team.linked;
  // Why the saved link cannot be read, said on its field until another is being typed.
  const unread =
    held?.failure && !editing ? CAL_LINK_FAILED[held.failure] : null;
  const clear = () => {
    write.reset();
    linkWrite.reset();
    setUrl("");
  };
  const save = (link: string) =>
    write.mutate(
      { teamId: team.id, source: selection, ...(link ? { url: link } : {}) },
      {
        onSuccess: () => {
          setStopping(false);
          onClose();
          toast(source === "none" ? LEAGUE_STOPPED : LEAGUE_SAVED);
        },
      },
    );
  const linkInput = (required: boolean, placeholder: string) => (
    <input
      name="url"
      type="url"
      inputMode="url"
      autoComplete="off"
      required={required}
      disabled={busy}
      placeholder={placeholder}
      value={url}
      onChange={(event) => setUrl(event.target.value)}
      ref={(node) => node?.setCustomValidity(linkFault(url, required))}
    />
  );
  return (
    <OfficePane
      title={team.name}
      onClose={onClose}
      busy={busy}
      unsaved={changed || !!url.trim()}
      refusal={
        !teamLink && !onCalendar && !stopping ? write.error?.message : undefined
      }
      footer={
        <Button
          type="submit"
          form={form}
          variant="primary"
          wide
          disabled={!dirty || busy}
        >
          {LEAGUE_SAVE}
        </Button>
      }
    >
      <Form
        id={form}
        className="stack office-league__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (source === "none" && team.source !== "none") {
            write.reset();
            setStopping(true);
            return;
          }
          const link = url.trim();
          if (onCalendar) {
            if (!editing) return onClose();
            linkWrite.mutate(
              { teamId: team.id, url: link },
              {
                onSuccess: () => {
                  onClose();
                  toast(LEAGUE_SAVED);
                },
              },
            );
            return;
          }
          if (!changed && !link) return onClose();
          save(link);
        }}
      >
        <div>
          <SelectField
            label={LEAGUE_FIELD}
            value={selection}
            onValueChange={(next) => {
              clear();
              setReplacing(false);
              setSource(next);
            }}
            options={[
              {
                value: "default",
                label: `Server default, ${sourceName(data, fallback)}`,
              },
              { value: "none", label: LEAGUE_NONE },
              ...data.sources.map((item) => ({
                value: item.id,
                label: item.name,
              })),
              ...(calendar && (mayLink || team.source === calendar.id)
                ? [{ value: calendar.id, label: calendar.name }]
                : []),
            ]}
            disabled={busy}
          />
          {!onCalendar && (
            <p className="office-league__note">
              {source === "none"
                ? LEAGUE_RECEIVES.none
                : LEAGUE_RECEIVES.synced}
            </p>
          )}
        </div>
        {onCalendar && mayLink && (
          <>
            <div>
              <div className="office-league__with">
                <Field
                  label={CAL_LINK}
                  error={
                    linkWrite.error instanceof Error
                      ? linkWrite.error.message
                      : unread
                  }
                >
                  {editing ? (
                    linkInput(true, "https://")
                  ) : (
                    <input key="held" readOnly value={held?.host ?? ""} />
                  )}
                </Field>
                {held &&
                  (editing ? (
                    <Button
                      disabled={busy}
                      onClick={() => {
                        clear();
                        setReplacing(false);
                      }}
                    >
                      Keep the old link
                    </Button>
                  ) : (
                    <Button disabled={busy} onClick={() => setReplacing(true)}>
                      {CAL_REPLACE}
                    </Button>
                  ))}
              </div>
              {!unread && (
                <p className="office-league__note">{CAL_LINK_SEEN}</p>
              )}
            </div>
            {held && (
              <div>
                <SelectField
                  label={CAL_ZONE}
                  value={zone}
                  disabled={busy}
                  options={(ZONES.some((item) => item.id === zone)
                    ? ZONES
                    : [{ id: zone, name: zone }, ...ZONES]
                  ).map((item) => ({ value: item.id, label: item.name }))}
                  onValueChange={(next) => {
                    setZone(next);
                    zoneWrite.mutate(
                      { teamId: team.id, zone: next },
                      {
                        onSuccess: () => toast(CAL_ZONE_SAVED),
                        onError: () => setZone(held.zone ?? ""),
                      },
                    );
                  }}
                />
                {zoneWrite.error instanceof Error && (
                  <p className="field-error" role="alert">
                    {zoneWrite.error.message}
                  </p>
                )}
              </div>
            )}
          </>
        )}
        {teamLink && (
          <div>
            <Field
              label={LEAGUE_TEAM_LINK}
              error={
                write.error instanceof Error && !stopping
                  ? write.error.message
                  : null
              }
            >
              {linkInput(
                linkRequired,
                team.linked ? "Another link" : "https://",
              )}
            </Field>
            {team.linked && (
              <p className="office-league__linked">
                <Link2 aria-hidden size={17} />
                {team.linked}
              </p>
            )}
          </div>
        )}
      </Form>
      <RinkSchedules team={team.id} teamName={team.name} />
      {stopping && (
        <ConfirmDialog
          title={leagueStopTitle(team.name)}
          tone="danger"
          confirm={LEAGUE_STOP}
          cancel="Keep syncing"
          busy={write.isPending}
          error={write.error}
          onClose={() => setStopping(false)}
          onConfirm={() => save("")}
        >
          <p>{LEAGUE_STOP_EFFECT}</p>
        </ConfirmDialog>
      )}
    </OfficePane>
  );
}
