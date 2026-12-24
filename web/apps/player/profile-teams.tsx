import { wearOf } from "../../../packages/ui/src/wear";
import { ASK_FOR_ACCESS, ROLE_REQUESTED } from "../../../src/copy";
import { Crest, clubCrest } from "../../brand";
import { Button } from "../../ui";
import type { MyTeam, PlayerMe, PlayerTeam } from "./api";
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
            <li
              className="profile-team"
              key={team.id}
              data-wear={wearOf(team.id)}
            >
              <Crest team={clubCrest(team)} size={32} decorative />
              <div>
                <b>{team.name}</b>
                {facts ? <p className="profile-teams__role">{facts}</p> : null}
              </div>
              {request ? (
                request.asked ? (
                  <span className="profile-team__state">{ROLE_REQUESTED}</span>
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
