import { Group, ListRow, RowList } from "../../../packages/ui/src";
import { ASK_FOR_ACCESS, ROLE_REQUESTED } from "../../../src/copy";
import { Crest, clubCrest } from "../../brand";
import { Button } from "../../ui";
import type { PlayerMe } from "./api";
import { Claims } from "./claim";
import { roleName, useProfileWrite } from "./shared";
import { profileTeams } from "./teams";

/** Under the field of a person whose games no team brings: the teams that wait for a role, and
 * the league records that may be theirs. */
export function NoTeam({ me }: { me: PlayerMe }) {
  const { isBusy, write } = useProfileWrite();
  const teams = profileTeams(me);
  const claims = !!me.personId && !teams.length;
  if (!teams.length && !claims) return null;
  return (
    <div className="calendar-results__list player-no-team">
      {claims && <Claims person={me} />}
      {teams.length > 0 && (
        <Group name="Teams">
          <RowList label="Teams" cells={{ lead: true, action: true }}>
            {teams.map((team) => {
              const request = me.accessAsks.find(
                ({ teamId }) => teamId === team.id,
              );
              return (
                <ListRow
                  key={team.id}
                  item={team.id}
                  lead={<Crest team={clubCrest(team)} size={32} decorative />}
                  name={team.name}
                  meta={[team.numeral, roleName(team.role)]
                    .filter(Boolean)
                    .join(", ")}
                  action={
                    request &&
                    (request.asked ? (
                      <span>{ROLE_REQUESTED}</span>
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
                    ))
                  }
                />
              );
            })}
          </RowList>
        </Group>
      )}
    </div>
  );
}
