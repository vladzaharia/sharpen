import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Button, ConfirmDialog, Notice, toast } from "../../../packages/ui/src";
import { ApiError } from "../../client";
import { plural } from "../../team/format";
import { useScheduleWrite } from "../../team/schedule";
import { scopedSearch, useWorkspace } from "../../workspace";
import { type SeasonData, seasonDates } from "./season-lanes";

export type Removal = NonNullable<SeasonData["removal"]>;

export const teamLinks = (preview: Removal) =>
  preview.connected
    ? plural(preview.connected, "current team link")
    : "No current team links";

export function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="office-season__said">
      {rows
        .filter(([, value]) => value)
        .map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** The parent keys this dialog by the exact preview. A changed preview needs fresh consent. */
export function SeasonDecision({
  data,
  preview,
  onClose,
  onRefresh,
}: {
  data: SeasonData;
  preview: Removal;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const write = useScheduleWrite(guild, data.csrf, "team-season");
  const [acknowledged, setAcknowledged] = useState(false);
  const restoring = preview.deletedAt !== null;
  const blocked = !restoring && preview.blocking > 0;
  const outstanding =
    !restoring && (preview.missing > 0 || preview.reviews > 0);
  const stale = write.error instanceof ApiError && write.error.status < 500;
  const disabled = blocked || stale || (outstanding && !acknowledged);
  const submit = () => {
    if (disabled || write.isPending) return;
    write.mutate(
      {
        action: restoring ? "season-restore" : "season-delete",
        season: data.key,
        preview: preview.token,
        confirmed: true,
        acknowledged,
      },
      {
        onSuccess: () => {
          toast(restoring ? "Season restored." : "Season deleted.");
          void navigate({
            to: "/league",
            search: scopedSearch(search, guild, { part: "seasons" }),
            replace: true,
          });
        },
      },
    );
  };
  const dates = seasonDates(preview.first, preview.last, data.timeZone);
  if (blocked)
    return (
      <ConfirmDialog
        title={`${data.name} still has games`}
        confirm="Review games"
        cancel="Close"
        tone="primary"
        onClose={onClose}
        onConfirm={() => {
          if (preview.firstBlocker)
            void navigate({
              to: "/games/$gameId",
              params: { gameId: preview.firstBlocker },
              search: scopedSearch(search, guild, { season: data.key }),
            });
        }}
        disabled={!preview.firstBlocker}
      >
        <p>{plural(preview.blocking, "open game")}</p>
      </ConfirmDialog>
    );
  return (
    <ConfirmDialog
      title={`${restoring ? "Restore" : "Delete"} ${data.name}?`}
      confirm={restoring ? "Restore season" : "Delete season"}
      cancel={restoring ? "Leave it" : "Keep season"}
      tone={restoring ? "primary" : "danger"}
      onClose={onClose}
      onConfirm={submit}
      disabled={disabled}
      busy={write.isPending}
      error={stale ? null : write.error}
    >
      <Facts
        rows={[
          ["Source", data.source],
          ["Dates", dates],
          ["Schedule", plural(preview.games, "game")],
          ["Teams", preview.teams.join(", ")],
          ["Team links", restoring ? teamLinks(preview) : ""],
        ]}
      />
      {restoring ? (
        <p>No posts for past games.</p>
      ) : (
        <>
          <p>League updates stop. Games and player records stay in history.</p>
          {outstanding && (
            <label className="check-row">
              <input
                type="checkbox"
                checked={acknowledged}
                disabled={write.isPending}
                onChange={(event) => setAcknowledged(event.target.checked)}
              />
              <span>
                {preview.missing > 0 &&
                  `Keep ${plural(preview.missing, "game")} without a score`}
                {preview.reviews > 0 &&
                  `${preview.missing > 0 ? " and close " : "Close "}${plural(preview.reviews, "open review")}`}
              </span>
            </label>
          )}
        </>
      )}
      {stale && write.error && (
        <>
          <Notice tone="error">{write.error.message}</Notice>
          <Button onClick={onRefresh}>Refresh preview</Button>
        </>
      )}
    </ConfirmDialog>
  );
}
