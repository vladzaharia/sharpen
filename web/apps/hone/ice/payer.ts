import type { Payer } from "../credit-view";

type Team = { guild: string; team: string; staff: boolean };

const key = ({ guild, team }: Team) => `hone:payer:${guild}:${team}`;

/** Who paid the last time a Captain or Alternate chose, on this device. */
export function lastPayer(scope: Team): Payer {
  try {
    return scope.staff && localStorage.getItem(key(scope)) === "player"
      ? "player"
      : "team";
  } catch {
    return "team";
  }
}

export function keepPayer(scope: Team, payer: Payer) {
  try {
    localStorage.setItem(key(scope), payer);
  } catch {
    // Without storage the team stands first again.
  }
}
