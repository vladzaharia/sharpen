import { useState } from "react";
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
import { Crest, prefersReducedMotion } from "../../brand";
import { Button, toast } from "../../ui";
import type { LeagueSuggestion, MyTeam, PlayerMe, PlayerTeam } from "./api";
import { useWrite } from "./shared";

/** A row that has been answered stays on screen until its exit has played. */
function useLeaving<T extends { key: string }>(rows: T[]) {
  const [held, setHeld] = useState<T[]>([]);
  const [leaving, setLeaving] = useState<string[]>([]);
  const leave = (row: T) => {
    if (prefersReducedMotion()) return;
    setHeld((was) => [...was.filter((r) => r.key !== row.key), row]);
    setLeaving((was) => [...was, row.key]);
  };
  const done = (key: string) => {
    setHeld((was) => was.filter((r) => r.key !== key));
    setLeaving((was) => was.filter((k) => k !== key));
  };
  const shown = [
    ...rows,
    ...held.filter((row) => !rows.some((r) => r.key === row.key)),
  ];
  return { shown, leaving, leave, done };
}

const Row = ({
  leaving,
  onGone,
  children,
}: {
  leaving: boolean;
  onGone: () => void;
  children: React.ReactNode;
}) => (
  <li
    className={`claim-row${leaving ? " claim-row--leaving" : ""}`}
    onAnimationEnd={(event) => {
      if (leaving && event.target === event.currentTarget) onGone();
    }}
  >
    <div className="claim-row__inner">{children}</div>
  </li>
);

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
  const listed = [...teams];
  for (const request of requests) {
    if (!listed.some((team) => team.id === request.teamId)) {
      listed.push({
        id: request.teamId,
        name: request.teamName,
        logo: request.logo,
      });
    }
  }
  if (!listed.length && !customTeam) return null;
  return (
    <section className="profile-teams">
      <h2 className="profile-h">Teams</h2>
      <ul className="profile-details__list">
        {listed.map((team) => {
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
              <Crest
                team={{ name: team.name, logoUrl: team.logo ?? request?.logo }}
                size={32}
                decorative
              />
              <div>
                <b>{team.name}</b>
                {facts ? <p className="profile-teams__role">{facts}</p> : null}
              </div>
              {request ? (
                request.asked ? (
                  <span className="profile-team__state">
                    Game access requested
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
  const suggestions = person.leagueSuggestions.map((row) => ({
    ...row,
    key: row.target,
  }));
  const out = useLeaving<LeagueSuggestion & { key: string }>(suggestions);
  if (!out.shown.length) return null;

  const claim = async (row: LeagueSuggestion & { key: string }) => {
    const outcome = await write(row.target, "league-claim", {
      target: row.target,
    });
    if (!outcome.ok) return;
    const result = outcome.data.claim;
    if (result === "linked") {
      toast(CLAIM_LINKED);
      out.leave(row);
    } else if (result === "contested") toast(CLAIM_CONTESTED, "neutral");
    else if (result === "taken") toast(CLAIM_TAKEN, "neutral");
  };
  const notMe = async (row: LeagueSuggestion & { key: string }) => {
    const outcome = await write(row.target, "league-not-me", {
      target: row.target,
    });
    if (outcome.ok) out.leave(row);
  };
  return (
    <section className="profile-claims">
      <h2 className="profile-h">{CLAIM_PROMPT}</h2>
      <ul className="profile-list claims">
        {out.shown.map((row) => (
          <Row
            key={row.key}
            leaving={out.leaving.includes(row.key)}
            onGone={() => out.done(row.key)}
          >
            <Crest
              team={{ name: row.teamName, logoUrl: row.logo }}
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
          </Row>
        ))}
      </ul>
    </section>
  );
}
