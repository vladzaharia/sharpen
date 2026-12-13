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
import { useWrite } from "./shared";

const meta = (row: LeagueSuggestion) =>
  [row.numeral ? `#${row.numeral}` : "", row.teamName, row.league]
    .filter(Boolean)
    .join(" · ");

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
  const { isBusy, write } = useWrite();
  const requests = person?.accessAsks ?? [];
  if (!teams.length && !customTeam) return null;
  return (
    <section className="profile-teams">
      <h2 className="profile-h">Teams</h2>
      <ul className="profile-details__list">
        {teams.map((team) => {
          const request = requests.find((row) => row.teamId === team.id);
          const role =
            team.role === "captain"
              ? "Captain"
              : team.role === "alternate"
                ? "Alternate"
                : null;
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
  const { isBusy, write } = useWrite();
  const suggestions = person.leagueSuggestions;
  if (!suggestions.length) return null;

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
    <section className="profile-claims">
      <h2 className="profile-h">{CLAIM_PROMPT}</h2>
      <ul className="profile-list claims">
        {suggestions.map((row) => (
          <li className="claim-row" key={row.target}>
            <Crest
              team={{
                name: row.teamName,
                logoUrl: row.logo,
                colour: row.color,
              }}
              size={22}
              decorative
            />
            <div className="claim-row__who">
              <b>{row.name}</b>
              <span>{meta(row)}</span>
            </div>
            <div className="claim-row__act">
              {row.claimed ? (
                <span className="claim-row__state">
                  {row.contested ? CLAIM_CONTESTED : CLAIM_WAITING}
                </span>
              ) : (
                <Button
                  variant="primary"
                  disabled={isBusy(row.target)}
                  onClick={() => void claim(row)}
                >
                  {THATS_ME}
                </Button>
              )}
              <Button
                disabled={isBusy(row.target)}
                onClick={() => void notMe(row)}
              >
                {NOT_ME}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
