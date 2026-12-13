import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { CalendarDays, Trophy } from "lucide-react";
import { useRef, useState } from "react";
import type { SeasonView } from "../../src/team/season";
import { FactsRow } from "../brand";
import { ApiError } from "../client";
import { Button, ConfirmDialog, Notice, toast } from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { plural } from "./format";
import { seasonDates } from "./season-list";

type Impact = NonNullable<SeasonView["removal"]>;

/** Two activations can arrive before React draws the pending button. */
export function useSeasonWrite(guild: string, csrf: string) {
  const write = useWrite(guild, csrf, "team");
  const sending = useRef(false);
  const mutate: typeof write.mutate = (payload, options) => {
    if (sending.current) return;
    sending.current = true;
    write.mutate(payload, {
      ...options,
      onSettled: (...args) => {
        sending.current = false;
        options?.onSettled?.(...args);
      },
    });
  };
  return { ...write, mutate };
}

export function SeasonImpact({ preview }: { preview: Impact }) {
  return (
    <div>
      <strong>
        {plural(preview.games, "game")} · {plural(preview.teams.length, "team")}
      </strong>
      {preview.teams.length > 0 && <p>{preview.teams.join(" · ")}</p>}
    </div>
  );
}

/** The parent keys this dialog by the exact preview. A changed preview needs fresh consent. */
export function SeasonDecision({
  data,
  preview,
  onClose,
  onRefresh,
}: {
  data: SeasonView & { timeZone: string; csrf: string };
  preview: Impact;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const write = useSeasonWrite(guild, data.csrf);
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
  return (
    <ConfirmDialog
      title={restoring ? "Restore season?" : "Delete season?"}
      confirm={restoring ? "Restore season" : "Delete season"}
      tone={restoring ? "primary" : "danger"}
      onClose={onClose}
      onConfirm={submit}
      disabled={disabled}
      busy={write.isPending}
      error={stale ? null : write.error}
    >
      <div>
        <strong>{data.name}</strong>
        <FactsRow
          items={[
            { icon: Trophy, text: data.source },
            {
              icon: CalendarDays,
              text: seasonDates(preview.first, preview.last, data.timeZone),
            },
          ]}
        />
      </div>
      <SeasonImpact preview={preview} />
      {blocked ? (
        <Notice tone="warning">
          {plural(preview.blocking, "open game")}.{" "}
          {preview.firstBlocker && (
            <Link
              to="/games/$gameId"
              params={{ gameId: preview.firstBlocker }}
              search={scopedSearch(search, guild)}
            >
              Review game
            </Link>
          )}
        </Notice>
      ) : restoring ? (
        <p>
          {preview.connected
            ? plural(preview.connected, "current team link")
            : "No current team links"}
          . No posts for past games.
        </p>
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
                  `${preview.missing > 0 ? " and close" : "Close"} ${plural(preview.reviews, "open review")}`}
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
