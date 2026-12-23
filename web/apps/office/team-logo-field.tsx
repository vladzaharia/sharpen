import { Image, Trash2, Upload } from "lucide-react";
import type { Team } from "../../../src/profiles";
import {
  type BadgeState,
  Button,
  IconButton,
  InFlight,
  StatusBadge,
} from "../../ui";
import type { TeamDraft } from "./team-draft";
import { TeamLogo } from "./team-logo";

type LogoState = TeamDraft["leagueState"];
const STATES: Partial<Record<LogoState, BadgeState>> = {
  retrying: "retrying",
  "no-link": "no-link",
  "no-image": "no-image",
  "upload-only": "upload-only",
  failed: "failed",
  "no-emoji": "not-in-discord",
};

function Choose({
  label,
  disabled,
  onFile,
}: {
  label: string;
  disabled: boolean;
  onFile(file?: File): void;
}) {
  return (
    <label className="button button--secondary upload-control">
      <Upload size={17} aria-hidden />
      {label}
      <input
        className="sr-only"
        type="file"
        accept="image/png,image/jpeg,image/gif"
        disabled={disabled}
        onChange={(event) => {
          onFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
    </label>
  );
}

/** The league's logo or an uploaded one. A saved team keeps both and wears one. */
export function TeamLogoField({
  team,
  draft,
  onRemove,
}: {
  team?: Team;
  draft: TeamDraft;
  onRemove(): void;
}) {
  const { blocked, hasLeague, hasUpload, leagueState, shown, source } = draft;
  const upload = (file?: File) => void draft.upload(file);
  const state = STATES[leagueState];
  const both = !!team && draft.tiles && (hasUpload || draft.showLeague);
  return (
    <fieldset className="field office-team-form__logo">
      <legend className="field-label">Logo</legend>
      {both && draft.showLeague && (
        <div className="office-team-form__logo-row">
          <label>
            <input
              type="radio"
              name="logo"
              checked={hasLeague && source === "league"}
              disabled={blocked || !hasLeague}
              onChange={() => void draft.choose("league")}
            />
            <span className="office-team-form__logo-mark">
              {hasLeague ? (
                <TeamLogo
                  id={source === "league" ? shown : undefined}
                  size={36}
                  src={draft.tileImage("league")}
                />
              ) : (
                <Image size={24} aria-hidden />
              )}
            </span>
            <span className="office-team-form__logo-name">
              League
              {leagueState === "pending" ? (
                <InFlight>Fetching</InFlight>
              ) : (
                state && (
                  <StatusBadge status={state}>
                    {state === "failed" ? "Couldn't fetch" : undefined}
                  </StatusBadge>
                )
              )}
            </span>
          </label>
          {(leagueState === "failed" || leagueState === "fetch") && (
            <Button
              disabled={blocked}
              onClick={() =>
                void draft.act({ action: "team-logo-retry", teamId: team.id })
              }
            >
              {leagueState === "fetch" ? "Fetch logo" : "Retry"}
            </Button>
          )}
        </div>
      )}
      <div className="office-team-form__logo-row">
        {both ? (
          <label>
            <input
              type="radio"
              name="logo"
              checked={hasUpload && source === "upload"}
              disabled={blocked || !hasUpload}
              onChange={() => void draft.choose("upload")}
            />
            <span className="office-team-form__logo-mark">
              {hasUpload ? (
                <TeamLogo
                  id={source === "upload" ? shown : undefined}
                  size={36}
                  src={draft.tileImage("upload")}
                />
              ) : draft.emojiEdited && draft.activeLogo ? (
                <TeamLogo id={draft.activeLogo.id} size={36} />
              ) : (
                <Image size={24} aria-hidden />
              )}
            </span>
            <span className="office-team-form__logo-name">Uploaded</span>
          </label>
        ) : (
          <TeamLogo id={draft.activeLogo?.id} size={36} />
        )}
        <Choose
          label={
            both
              ? hasUpload
                ? "Replace"
                : "Upload"
              : draft.activeLogo
                ? "Replace logo"
                : "Upload logo"
          }
          disabled={blocked}
          onFile={upload}
        />
        {draft.tiles && hasUpload && team && (
          <IconButton
            label="Remove logo"
            variant="quiet"
            disabled={blocked}
            onClick={onRemove}
          >
            <Trash2 size={18} />
          </IconButton>
        )}
      </div>
      {draft.uploading && <InFlight>Uploading</InFlight>}
      {draft.fileError && (
        <p className="field-error" role="alert">
          {draft.fileError}
        </p>
      )}
    </fieldset>
  );
}
