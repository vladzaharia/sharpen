import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import type { Team } from "../../../src/profiles";
import { TEAM_EDIT_CHANGED, TEAM_EDIT_REMOVED } from "../../../src/team-edit";
import { ApiError, type Teams } from "../../client";
import { Styles } from "../../shell/styles";
import {
  Button,
  ConfirmDialog,
  Failure,
  Field,
  Form,
  Notice,
  Pending,
  SelectField,
} from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { OfficePane } from "./parts/office-pane";
import { type TeamDraft, useTeamDraft } from "./team-draft";
import css from "./team-form.css?url";
import { JerseyEditor } from "./team-jerseys";
import { TeamLogo } from "./team-logo";
import { TeamLogoField } from "./team-logo-field";

/** Someone else saved this team while its fields were open: both, side by side. */
function Changed({ draft }: { draft: TeamDraft }) {
  const { latest, readError } = draft;
  if (draft.reading) return <Pending />;
  if (readError)
    return <Failure error={readError} retry={() => void draft.reload()} />;
  if (draft.removed) return <Notice tone="warning">{TEAM_EDIT_REMOVED}</Notice>;
  if (!latest)
    return (
      <Failure
        error={new Error("Team unavailable.")}
        retry={() => void draft.reload()}
      />
    );
  const logo = (id?: string | null) =>
    id ? <TeamLogo id={id} size={28} /> : "None";
  const color = (value: string) => (
    <span className="office-changed__color">
      <i style={{ backgroundColor: value }} />
      {value}
    </span>
  );
  return (
    <div className="office-changed">
      <Notice tone="warning">{TEAM_EDIT_CHANGED}</Notice>
      <table>
        <thead>
          <tr>
            <td />
            <th scope="col">Saved</th>
            <th scope="col">Yours</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Name</th>
            <td>{latest.name}</td>
            <td>{draft.name}</td>
          </tr>
          <tr>
            <th scope="row">Color</th>
            <td>{color(latest.labelColor)}</td>
            <td>{color(draft.color)}</td>
          </tr>
          <tr>
            <th scope="row">Logo</th>
            <td>{logo(latest.logoEmojiId)}</td>
            <td>{logo(draft.activeLogo?.id)}</td>
          </tr>
        </tbody>
      </table>
      <div className="actions">
        <Button onClick={() => draft.resume(false)}>Use saved</Button>
        <Button onClick={() => draft.resume(true)}>Keep mine</Button>
      </div>
    </div>
  );
}

function RemoveLogo({
  team,
  draft,
  onClose,
}: {
  team: Team;
  draft: TeamDraft;
  onClose(): void;
}) {
  const { hasLeague, source, stored, write } = draft;
  return (
    <ConfirmDialog
      title="Remove uploaded logo?"
      tone="danger"
      confirm="Remove"
      cancel="Keep logo"
      busy={write.isPending}
      error={write.error}
      onClose={onClose}
      onConfirm={async () => {
        if (await draft.act({ action: "team-logo-remove", teamId: team.id }))
          onClose();
      }}
    >
      <div className="office-logo__swap">
        <TeamLogo
          id={stored?.emojiId}
          size={64}
          src={draft.tileImage("upload")}
        />
        <ArrowRight size={20} aria-hidden />
        {hasLeague ? (
          <TeamLogo
            id={source === "league" ? stored?.emojiId : undefined}
            size={64}
            src={draft.tileImage("league")}
          />
        ) : (
          <span>No logo</span>
        )}
      </div>
    </ConfirmDialog>
  );
}

function DeleteTeam({
  team,
  draft,
  onClose,
  onDeleted,
}: {
  team: Team;
  draft: TeamDraft;
  onClose(): void;
  onDeleted(): void;
}) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const { current, removed, stale, write } = draft;
  const name = current?.name ?? team.name;
  const held = write.error instanceof ApiError && write.error.status === 400;
  return (
    <ConfirmDialog
      title={held ? `${name} cannot be deleted yet` : `Delete ${name}?`}
      tone="danger"
      confirm="Delete team"
      cancel={held ? "Close" : "Keep team"}
      disabled={stale || held}
      busy={write.isPending}
      error={write.error}
      onClose={onClose}
      onConfirm={async () => {
        if (await draft.act({ action: "team-delete", id: team.id }))
          onDeleted();
      }}
    >
      {stale && (
        <Notice tone="warning">
          {removed ? TEAM_EDIT_REMOVED : TEAM_EDIT_CHANGED}
        </Notice>
      )}
      {!held && (
        <p>
          This deletes the team’s games. Player profiles keep the team name.
        </p>
      )}
      {write.error && moduleOn(scope, "team") && (
        <Link
          className="button button--secondary"
          to="/games"
          search={scopedSearch(search, scope.guild, { team: team.id })}
        >
          View games
        </Link>
      )}
    </ConfirmDialog>
  );
}

/** Adds a team, or changes its name, logo, color and jerseys. */
export function TeamForm({
  team,
  data,
  onClose,
  onSaved,
}: {
  team?: Team;
  data: Teams;
  onClose: () => void;
  onSaved: (message: string, removed?: boolean) => void;
}) {
  const draft = useTeamDraft(team, data, onSaved);
  const { blocked, busy, directory, manual, picked, tiles, write } = draft;
  const [asking, setAsking] = useState<"delete" | "logo">();
  const ask = (next?: typeof asking) => {
    write.reset();
    setAsking(next);
  };
  const { activeLogo } = draft;
  const first = !team;
  return (
    <OfficePane
      title={team ? `Edit ${draft.current?.name ?? team.name}` : "Add team"}
      onClose={onClose}
      busy={busy}
      refusal={!asking && !draft.stale && write.error?.message}
      footer={
        <Button
          variant="primary"
          type="submit"
          form="team-form"
          disabled={blocked || !draft.name.trim() || (!manual && !picked)}
        >
          {first ? "Add team" : "Save"}
        </Button>
      }
    >
      <Styles href={css} />
      {draft.stale && <Changed draft={draft} />}
      <Form
        id="team-form"
        className="office-team-form"
        onSubmit={(event) => void draft.save(event)}
      >
        <div
          className="office-team-form__name"
          data-tour={first ? "office-team-name" : undefined}
          data-tour-control='[role="combobox"], input[name="name"]'
        >
          {directory && directory.teams.length > 0 && (
            <SelectField
              label="Team"
              empty="Choose a team"
              value={picked}
              disabled={busy}
              onValueChange={draft.setPicked}
              options={[
                ...directory.teams.map((one) => ({
                  value: one.key,
                  label: [one.name, one.division, one.season]
                    .filter(Boolean)
                    .join(" · "),
                })),
                { value: "manual", label: "Other team" },
              ]}
            />
          )}
          {manual && (
            <Field label="Name">
              <input
                name="name"
                disabled={busy}
                value={draft.name}
                onChange={(event) => draft.setName(event.target.value)}
                maxLength={80}
                required
              />
            </Field>
          )}
          {directory && manual && (
            <Field label={`${directory.name} team link`}>
              <input
                type="url"
                name="teamUrl"
                disabled={busy}
                value={draft.teamUrl}
                onChange={(event) => draft.setTeamUrl(event.target.value)}
              />
            </Field>
          )}
        </div>
        <TeamLogoField team={team} draft={draft} onRemove={() => ask("logo")} />
        <div className="office-team-form__pair">
          <Field label="Color">
            <input
              type="color"
              data-tour={first ? "office-team-color" : undefined}
              disabled={busy}
              value={draft.color}
              onChange={(event) => draft.setColor(event.target.value)}
            />
          </Field>
          {(!tiles || !draft.hasUpload || draft.emojiEdited) && (
            <SelectField
              label="Emoji"
              options={(activeLogo &&
              !data.emojis.some((emoji) => emoji.id === activeLogo.id)
                ? [...data.emojis, activeLogo]
                : data.emojis
              ).map(({ id, name }) => ({ value: id, label: name }))}
              value={activeLogo?.id ?? ""}
              empty="None"
              disabled={blocked}
              onValueChange={(value) => void draft.changeLogo(value)}
            />
          )}
        </div>
        <JerseyEditor
          value={draft.jerseys}
          change={draft.setJerseys}
          labelColor={draft.color}
          disabled={blocked}
        />
        {team && (
          <Button
            variant="quiet"
            className="is-danger office-team-form__delete"
            onClick={() => ask("delete")}
            disabled={blocked}
          >
            Delete team
          </Button>
        )}
      </Form>
      {asking === "logo" && team && (
        <RemoveLogo team={team} draft={draft} onClose={() => ask()} />
      )}
      {asking === "delete" && team && (
        <DeleteTeam
          team={team}
          draft={draft}
          onClose={() => ask()}
          onDeleted={() => onSaved("Team deleted.", true)}
        />
      )}
    </OfficePane>
  );
}
