import { useTourPlan } from "../../tour/context";
import type { Hero, PlayerGameRow, PlayerInvitation, PlayerMe } from "./api";

export function useGameTour({
  row,
  now,
  hero,
  me,
  ask,
  roster,
  late,
  home = false,
}: {
  row?: PlayerGameRow;
  now: number;
  hero?: Hero | null;
  me?: PlayerMe;
  ask?: PlayerInvitation | null;
  roster: boolean;
  late: boolean;
  home?: boolean;
}) {
  const invitation = ask ?? (row?.guest?.state === "asked" ? row.guest : null);
  const open =
    !!row &&
    row.state === "scheduled" &&
    row.startsAt > now &&
    hero?.stage !== "started" &&
    hero?.stage !== "final";
  const counts = hero?.counts;
  const seat =
    me?.kind === "goalie"
      ? counts?.goalies
      : me?.kind === "skater"
        ? counts?.skaters
        : null;
  const full = !!seat?.max && seat.in >= seat.max && row?.mine?.status !== "in";
  const steps: string[] = [];
  if (open && invitationOpen(invitation, now)) {
    steps.push(
      "player-game-time",
      invitation.until < invitation.closesAt
        ? "player-turn"
        : "player-deadline",
      "player-position",
      "player-invite",
    );
  } else if (open && roster && !row.guest && !invitation) {
    steps.push(
      "player-game-time",
      row.reconfirm
        ? "player-reconfirm"
        : full
          ? "player-full"
          : "player-answer",
    );
    if (row.waitlist) steps.push("player-waiting");
    else if (late && !row.reconfirm && row.mine?.status === "in")
      steps.push("player-late");
    if (home) steps.push("player-game-details");
    steps.push("player-game-replies");
  }
  useTourPlan(
    "strideAnswer",
    row && steps.length
      ? {
          game: row.id,
          subject: JSON.stringify([row.teamId, row.id, invitation?.askId]),
          steps,
        }
      : { steps: [] },
  );
  return full;
}

function invitationOpen(
  invitation: PlayerInvitation | null,
  now: number,
): invitation is PlayerInvitation {
  return !!invitation && now < invitation.until && now < invitation.closesAt;
}
