import { Link, useSearch } from "@tanstack/react-router";
import {
  BookOpen,
  ListOrdered,
  Share2,
  Shuffle,
  UserPlus,
  Users,
} from "lucide-react";
import { ListRow, RowList } from "../../../../packages/ui/src";
import { sayBlocked } from "../../../../packages/ui/src/blocked";
import { Slab } from "../../../../packages/ui/src/slab";
import {
  findWho,
  LINEUP_METHOD_HELD_CLOSED,
  LINEUP_METHOD_HELD_SAVING,
  LINEUP_METHOD_LABEL,
  SUBS,
} from "../../../../src/copy";
import { SideLink } from "../../../shell/area";
import { LineupOptions } from "../../../team/lineup-options";
import { scopedSearch } from "../../../workspace";
import { RallyActions } from "../../device/phone";
import { DraftCheck } from "../../hone/draft";
import { SHARE_LINK, useSharePage } from "../../page-actions";
import { SteppedTask } from "../../step";
import type { ScreenProps } from "../frame";
import { methodOp, moveOp } from "../lineup-model";
import { useRallyQueues } from "../queues";
import { findSubSide } from "../side-paths";
import type { LineupState } from "./state";

const METHODS = [
  { value: "smart", label: "Hone" },
  { value: "traditional", label: "Traditional" },
] as const;

/** How the lines are made, and the ways out of them. */
export function LineupSetup({
  props,
  it,
  onWaitlist,
  onClose,
}: {
  props: ScreenProps;
  it: LineupState;
  onWaitlist: () => void;
  onClose: () => void;
}) {
  const { game, send, time, ops, held, online } = props;
  const { method, enabled, roster } = it;
  const scope = useSearch({ strict: false });
  const page = useSharePage();
  const { post } = useRallyQueues();
  const smart = enabled && game.honeEnabled !== false && method;
  const reason = !time.beforeStart
    ? LINEUP_METHOD_HELD_CLOSED
    : it.busy || it.held || method?.queued
      ? LINEUP_METHOD_HELD_SAVING
      : null;
  return (
    <SteppedTask title="Lineup setup" onClose={onClose}>
      <div className="rally-board__setup">
        {method && (
          <LineupOptions
            lineupEnabled={enabled}
            matchPositions={method.matchPositions}
            disabled={!time.beforeStart || method.queued || it.busy}
            onChange={(patch) =>
              void send({
                action: "lineup-method",
                gameId: game.id,
                teamId: game.teamId,
                ...patch,
              })
            }
          />
        )}
        {smart && (
          <div className="rally-board__method">
            <b aria-hidden>{LINEUP_METHOD_LABEL}</b>
            <Slab
              label={LINEUP_METHOD_LABEL}
              options={METHODS}
              value={smart.method}
              onBlocked={reason ? () => sayBlocked(reason) : undefined}
              onChange={(next) => void send(methodOp(game, next))}
            />
          </div>
        )}
        <RowList label="Lineup" cells={{ lead: true }}>
          {roster && roster.state !== "published" && (
            <ListRow
              lead={<Shuffle aria-hidden />}
              name="Rebuild lineup"
              open={
                <button
                  type="button"
                  disabled={!it.ready}
                  onClick={() => {
                    void it.run("roster-rebuild");
                    onClose();
                  }}
                />
              }
            />
          )}
          {time.beforeStart && (
            <ListRow
              lead={<UserPlus aria-hidden />}
              name={findWho("skater", null)}
              open={<SideLink side={findSubSide(game.id, "skater")} />}
            />
          )}
          <ListRow
            lead={<ListOrdered aria-hidden />}
            name={SUBS}
            open={<SideLink side="subs" />}
          />
          <ListRow
            lead={<Users aria-hidden />}
            name="Waitlist"
            open={<button type="button" onClick={onWaitlist} />}
          />
          <ListRow
            lead={<BookOpen aria-hidden />}
            name="Game details"
            open={
              <Link
                to="/apps/gameday/$gameId"
                params={{ gameId: game.id }}
                search={scopedSearch(scope, game.guildId, {
                  team: game.teamId,
                  tab: "game",
                })}
              />
            }
          />
          {page && (
            <ListRow
              lead={<Share2 aria-hidden />}
              name={SHARE_LINK}
              open={<button type="button" onClick={page.share} />}
            />
          )}
        </RowList>
        {smart &&
          time.beforeStart &&
          smart.method === "smart" &&
          !smart.queued &&
          !held &&
          !ops.length && (
            <DraftCheck
              game={game}
              onSwap={(from, to, evidenceVersion) =>
                void send({ ...moveOp(game, from, to), evidenceVersion })
              }
              onOffer={(evidenceVersion, expectedRevision) =>
                // Sent apart from the queue: nothing on the screen waits for it or says it failed.
                void post(
                  "/api/gameday/action",
                  {
                    action: "roster-advice-seen",
                    gameId: game.id,
                    evidenceVersion,
                    expectedRevision,
                    opId: crypto.randomUUID(),
                  },
                  AbortSignal.timeout(20_000),
                ).catch(() => {})
              }
              disabled={it.busy || !time.lineupOpen || !online}
            />
          )}
        {online && (
          <RallyActions
            game={game}
            published={
              enabled && game.roster?.published?.at
                ? game.roster.published.at * 1000
                : undefined
            }
          />
        )}
        {page?.dialog}
      </div>
    </SteppedTask>
  );
}
