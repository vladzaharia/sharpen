import { useId, useState } from "react";
import {
  ASK_FOR_ACCESS,
  CLAIM_CONTESTED,
  CLAIM_LINKED,
  CLAIM_PROMPT,
  CLAIM_TAKEN,
  CLAIM_WAITING,
  NOT_ME,
  THATS_ME,
} from "../../../src/copy";
import { Crest, clubCrest } from "../../brand";
import { Button } from "../../ui";
import type { LeagueSuggestion, MyTeam, PlayerMe, PlayerTeam } from "./api";
import { roleName, useProfileWrite } from "./shared";

/** Show access on the same row as the player's jersey, including a linked team awaiting a Discord role. */
export function PlayerTeams({
  teams,
  person,
  customTeam,
}: {
  teams: (PlayerTeam & Partial<MyTeam>)[];
  person?: PlayerMe | null;
  customTeam?: string;
}) {
  const { isBusy, write } = useProfileWrite();
  const requests = person?.accessAsks ?? [];
  if (!teams.length && !customTeam) return null;
  return (
    <section className="profile-teams">
      <h2 className="profile-h">Teams</h2>
      <ul className="profile-details__list">
        {teams.map((team) => {
          const request = requests.find((row) => row.teamId === team.id);
          const role = roleName(team.role);
          const number =
            team.numeral && team.numeral !== person?.numeral
              ? `#${team.numeral}`
              : null;
          const facts = [role, number].filter(Boolean).join(" · ");
          return (
            <li className="profile-team" key={team.id}>
              <Crest team={clubCrest(team)} size={32} decorative />
              <div>
                <b>{team.name}</b>
                {facts ? <p className="profile-teams__role">{facts}</p> : null}
              </div>
              {request ? (
                request.asked ? (
                  <span className="profile-team__state">
                    Discord role requested
                  </span>
                ) : (
                  <Button
                    disabled={isBusy(team.id)}
                    onClick={() =>
                      void write(
                        team.id,
                        "access-ask",
                        { teamId: team.id },
                        { waitForRead: true },
                      )
                    }
                  >
                    {ASK_FOR_ACCESS}
                  </Button>
                )
              ) : null}
            </li>
          );
        })}
        {customTeam ? (
          <li className="profile-team">
            <Crest team={{ name: customTeam }} size={32} decorative />
            <b>{customTeam}</b>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

export function Claims({ person }: { person: PlayerMe }) {
  const { busy, write } = useProfileWrite();
  const name = useId();
  const [target, select] = useState<string>();
  const suggestions = person.leagueSuggestions;
  if (!suggestions.length) return null;
  const pending = suggestions.find((suggestion) => suggestion.claimed);
  const several = suggestions.length > 1;
  const chosen = several
    ? suggestions.find((row) => row.target === target)
    : suggestions[0];
  const disabled = busy !== null || !chosen;

  const claim = async (row: LeagueSuggestion) => {
    const outcome = await write(
      row.target,
      "league-claim",
      {
        target: row.target,
      },
      { waitForRead: true },
    );
    if (!outcome.ok) return;
    const result = outcome.data.claim;
    if (result === "linked") {
      outcome.notify(CLAIM_LINKED);
    } else if (result === "contested")
      outcome.notify(CLAIM_CONTESTED, "neutral");
    else if (result === "taken") outcome.notify(CLAIM_TAKEN, "neutral");
  };
  const notMe = (row: LeagueSuggestion) =>
    write(
      row.target,
      "league-not-me",
      {
        target: row.target,
      },
      { waitForRead: true },
    );
  return (
    <section className="profile-claims" aria-labelledby={name}>
      <h2 id={name} data-tour={!pending ? "player-claim" : undefined}>
        {CLAIM_PROMPT}
      </h2>
      <ul className="profile-list claims">
        {suggestions.map((row) => {
          const who = (
            <>
              <Crest
                team={{
                  name: row.teamName,
                  logoUrl: row.logo,
                  colour: row.color,
                }}
                size={32}
                decorative
              />
              <span className="claim-row__who">
                <b>
                  {row.name}
                  {row.numeral && <> #{row.numeral}</>}
                </b>
                <span>
                  {[row.teamName, row.league].filter(Boolean).join(" · ")}
                </span>
                {row.claimed && (
                  <span
                    data-tour={
                      row === pending ? "player-claim-pending" : undefined
                    }
                  >
                    {row.contested ? CLAIM_CONTESTED : CLAIM_WAITING}
                  </span>
                )}
              </span>
            </>
          );
          return (
            <li key={row.target}>
              {several ? (
                <label className="claim-row">
                  {who}
                  <input
                    type="radio"
                    name={name}
                    value={row.target}
                    checked={target === row.target}
                    disabled={busy !== null}
                    onChange={() => select(row.target)}
                  />
                </label>
              ) : (
                <div className="claim-row">{who}</div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="claim-row__act">
        {!chosen?.claimed && (
          <Button
            variant="primary"
            disabled={disabled}
            onClick={() => chosen && void claim(chosen)}
          >
            {THATS_ME}
          </Button>
        )}
        <Button
          disabled={disabled}
          onClick={() => chosen && void notMe(chosen)}
        >
          {NOT_ME}
        </Button>
      </div>
    </section>
  );
}
