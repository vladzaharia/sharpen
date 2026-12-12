import { useState } from "react";
import {
  ACCESS_ASKED,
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
import type { AccessAsk, LeagueSuggestion, PlayerMe } from "./api";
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

/** Discord's Is this you? and Ask for access, on my profile: nothing shows when there is nothing to answer. */
export function Claims({ person }: { person: PlayerMe }) {
  const { isBusy, write } = useWrite();
  const suggestions = person.leagueSuggestions.map((row) => ({
    ...row,
    key: row.target,
  }));
  const asks = person.accessAsks.map((row) => ({ ...row, key: row.teamId }));
  const out = useLeaving<LeagueSuggestion & { key: string }>(suggestions);
  const outAsks = useLeaving<AccessAsk & { key: string }>(asks);
  if (!out.shown.length && !outAsks.shown.length) return null;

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
  const ask = async (row: AccessAsk) => {
    const outcome = await write(row.teamId, "access-ask", {
      teamId: row.teamId,
    });
    if (outcome.ok) toast(ACCESS_ASKED);
  };

  return (
    <section className="profile-claims">
      <h2 className="profile-h">
        {out.shown.length ? CLAIM_PROMPT : "Team access"}
      </h2>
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
        {outAsks.shown.map((row) => (
          <Row
            key={row.key}
            leaving={outAsks.leaving.includes(row.key)}
            onGone={() => outAsks.done(row.key)}
          >
            <Crest
              team={{ name: row.teamName, logoUrl: row.logo }}
              size={22}
              decorative
            />
            <div className="claim-row__who">
              <b>{row.teamName}</b>
            </div>
            <div className="claim-row__act">
              {row.asked ? (
                <span className="claim-row__state">{ACCESS_ASKED}</span>
              ) : (
                <Button
                  disabled={isBusy(row.teamId)}
                  onClick={() => void ask(row)}
                >
                  {ASK_FOR_ACCESS}
                </Button>
              )}
            </div>
          </Row>
        ))}
      </ul>
    </section>
  );
}
