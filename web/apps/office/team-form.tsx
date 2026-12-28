import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowRight, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { moduleOn } from "../../../src/core/module-registry";
import type { Team } from "../../../src/profiles";
import { TEAM_EDIT_CHANGED, TEAM_EDIT_REMOVED } from "../../../src/team-edit";
import { ApiError, type Teams } from "../../client";
import { Styles } from "../../shell/styles";
import {
  Button,
  ConfirmDialog,
  Field,
  Form,
  Notice,
  SelectField,
} from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { OfficePane } from "./parts/office-pane";
import { playersQuery } from "./players-query";
import { FailedRead, LoadingRows } from "./states";
import { teamDeleteWords } from "./takes";
import { type TeamDraft, useTeamDraft } from "./team-draft";
import css from "./team-form.css?url";
import { JerseyEditor } from "./team-jerseys";
import { TeamLogo } from "./team-logo";
import { TeamLogoField } from "./team-logo-field";
import { useTeams } from "./teams-data";

/** Someone else saved this team while its fields were open: both, side by side. */
function Changed({ draft }: { draft: TeamDraft }) {
  const { latest, readError } = draft;
  if (draft.reading) return <LoadingRows what="the team" rows={3} />;
  if (readError)
    return (
      <FailedRead
        strip
        what="the team"
        error={readError}
        retry={() => void draft.reload()}
      />
    );
  if (draft.removed) return <Notice tone="warning">{TEAM_EDIT_REMOVED}</Notice>;
  if (!latest)
    return (
      <FailedRead strip what="the team" retry={() => void draft.reload()} />
    );
  const logo = (id?: string | null) =>
    id ? <TeamLogo id={id} size={28} /> : "None";
  const color = (value: string) => (
    <span className="office-team-form__changed-color">
      <i style={{ backgroundColor: value }} />
      {value}
    </span>
  );
  const same = (one: string, other: string) =>
    one.toLowerCase() === other.toLowerCase();
  return (
    <div className="office-team-form__changed">
      <p role="alert">
        <TriangleAlert size={18} aria-hidden />
        {draft.current?.name ?? latest.name} changed while you were editing
      </p>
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
            <td data-differs={latest.name !== draft.name.trim() || undefined}>
              {latest.name}
            </td>
            <td>{draft.name}</td>
          </tr>
          <tr>
            <th scope="row">Color</th>
            <td
              data-differs={!same(latest.labelColor, draft.color) || undefined}
            >
              {color(latest.labelColor)}
            </td>
            <td>{color(draft.color)}</td>
          </tr>
          <tr>
            <th scope="row">Logo</th>
            <td>{logo(latest.logoEmojiId)}</td>
            <td>{logo(draft.activeLogo?.id)}</td>
          </tr>
        </tbody>
      </table>
      <div className="office-team-form__changed-choice">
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
      confirm="Remove logo"
      tone="danger"
      cancel="Keep logo"
      busy={write.isPending}
      error={write.error}
      onClose={onClose}
      onConfirm={async () => {
        if (await draft.act({ action: "team-logo-remove", teamId: team.id }))
          onClose();
      }}
    >
      <div className="office-team-form__logo-swap">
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
  onLeave,
  onDeleted,
}: {
  team: Team;
  draft: TeamDraft;
  onClose(): void;
  onLeave(): void;
  onDeleted(): void;
}) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { current, removed, stale, write } = draft;
  const name = current?.name ?? team.name;
  const games = useTeams().data?.games;
  const players = useQuery(playersQuery(scope.guild, "", "")).data?.players;
  const takes = teamDeleteWords(
    team.id,
    games && (games[team.id] ?? 0),
    players,
  );
  const held = write.error instanceof ApiError && write.error.status === 400;
  if (held) {
    const film = /\bfilm\b/i.test(write.error?.message ?? "");
    const open = film || moduleOn(scope, "team");
    return (
      <ConfirmDialog
        title={`${name} cannot be deleted yet`}
        cancel={open ? "Close" : null}
        confirm={film ? "Open film" : open ? "View games" : "Close"}
        onClose={onClose}
        onConfirm={() => {
          if (!open) return onClose();
          onLeave();
          void navigate(
            film
              ? {
                  to: "/teams/$teamId",
                  params: { teamId: team.id },
                  search: scopedSearch(search, scope.guild, { part: "film" }),
                }
              : {
                  to: "/games",
                  search: scopedSearch(search, scope.guild, { team: team.id }),
                },
          );
        }}
      >
        <p>{write.error?.message}</p>
      </ConfirmDialog>
    );
  }
  return (
    <ConfirmDialog
      title={`Delete ${name}?`}
      tone="danger"
      confirm="Delete team"
      cancel="Keep team"
      disabled={stale}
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
      <p>{takes} Player profiles keep the team name.</p>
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
      error={asking ? null : write.error}
      refusal={
        !asking && !draft.stale && (write.error?.message || draft.fileRefusal)
      }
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
                    .join(", "),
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
              options={draft.emojis.map(({ id, name }) => ({
                value: id,
                label: name,
                content: (
                  <span className="office-team-form__emoji">
                    <TeamLogo id={id} size={20} />
                    {name}
                  </span>
                ),
              }))}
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
          onLeave={onClose}
          onDeleted={() => onSaved("Team deleted.", true)}
        />
      )}
    </OfficePane>
  );
}
