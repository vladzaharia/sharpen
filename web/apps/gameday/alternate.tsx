import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ALERT_NOT_SAVED, namedRank, RANK_NAMES } from "../../../src/copy";
import type { GamedayPlayer } from "../../../src/team/gameday-home";
import { ApiError } from "../../client";
import { Switch, toast } from "../../ui";
import { playersQuery, todayKey } from "./data";
import { useOnline } from "./gameday";
import { useRallyQueues } from "./queues";

/** A Captain's switch on a player of the team: an Alternate, or a player. It needs a signal. */
export function AlternateSwitch({
  guild,
  team,
  player,
}: {
  guild: string;
  team: string;
  player: Pick<GamedayPlayer, "personId" | "name" | "rank">;
}) {
  const { personId, name } = player;
  const client = useQueryClient();
  const online = useOnline();
  const { post } = useRallyQueues();
  const [saving, setSaving] = useState(false);
  /** The row says it at once; the server's answer is read again either way. */
  const show = (rank: GamedayPlayer["rank"]) =>
    client.setQueryData(
      playersQuery(guild, team).queryKey,
      (read) =>
        read && {
          ...read,
          groups: read.groups.map((group) => ({
            ...group,
            players: group.players.map((row) =>
              row.personId === personId ? { ...row, rank } : row,
            ),
          })),
        },
    );
  async function set(on: boolean, undoing = false) {
    const rank = on ? "alternate" : "player";
    setSaving(true);
    await client.cancelQueries(playersQuery(guild, team));
    show(rank);
    try {
      await post(
        "/api/gameday/action",
        {
          action: "alternate-set",
          teamId: team,
          personId,
          rank,
          opId: crypto.randomUUID(),
        },
        AbortSignal.timeout(20_000),
      );
      toast(
        namedRank(name, on),
        "success",
        undoing ? {} : { undo: () => void set(!on, true) },
      );
    } catch (error) {
      show(on ? "player" : "alternate");
      toast(
        error instanceof ApiError ? error.message : ALERT_NOT_SAVED,
        "error",
      );
    } finally {
      setSaving(false);
      void client.invalidateQueries({ queryKey: todayKey(guild) });
    }
  }
  return (
    <Switch
      label={RANK_NAMES.alternate}
      checked={player.rank === "alternate"}
      disabled={!online}
      pending={saving}
      onCheckedChange={(on) => void set(on)}
    />
  );
}
