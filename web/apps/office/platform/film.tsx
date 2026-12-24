import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Empty,
  InlineCode,
  ListRow,
  Pending,
  RowList,
  toast,
} from "../../../../packages/ui/src";
import type {
  FilmApproval,
  FilmReservation,
  FilmResult,
} from "../../../../src/platform-film";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { ApiError, get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { accessRefused } from "../../../query-client";
import { Task } from "../../../shell/side";
import { when } from "../../../ui";

type Read = { csrf: string; reservations: FilmReservation[] };
type Selection = { reservation: FilmReservation; csrf: string };
const submitted = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "long",
  timeZone: DEFAULT_TIMEZONE,
});
/** Load the operator’s reservations only while its server action is open. */
export function FilmReview({
  guild,
  close,
}: {
  guild: string;
  close: () => void;
}) {
  const path = `/api/platform/servers/${guild}/film`;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["platform", "server", guild, "film"],
    queryFn: ({ signal }) => get<Read>(path, { signal }),
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const [selected, setSelected] = useState<Selection | null>(null);
  const [checked, setChecked] = useState(false);
  const writing = useRef(false);
  const scope = `platform:${guild}`;
  const write = useMutation({
    gcTime: 0,
    mutationFn: ({ reservation, csrf }: Selection) =>
      post<FilmResult>(path, "", csrf, {
        ...reservation,
        confirmed: true,
      } satisfies FilmApproval),
    onSuccess: ({ status }) => {
      close();
      toast(
        status === "duplicate"
          ? "This one was already counted"
          : "Counted in full",
        "neutral",
        scope,
      );
      void client.invalidateQueries({ queryKey: ["platform", "audit"] });
    },
    onError: async (error) => {
      if (accessRefused(error)) {
        close();
        await client.resetQueries({ queryKey: ["platform", "server", guild] });
      } else if (error instanceof ApiError && error.code === "stale") {
        setSelected(null);
        await query.refetch();
        toast(error.message, "error", scope);
      }
    },
    onSettled: () => {
      writing.current = false;
    },
  });

  // A changed grant or reservation requires a fresh selection.
  const current =
    selected &&
    query.isSuccess &&
    query.data.csrf === selected.csrf &&
    query.data.reservations.some(
      (c) =>
        c.jobId === selected.reservation.jobId &&
        c.created === selected.reservation.created &&
        c.version === selected.reservation.version,
    );
  useEffect(() => {
    if (selected && !current) setSelected(null);
  }, [current, selected]);
  if (selected && current) {
    const { reservation } = selected;
    return (
      <ConfirmDialog
        title="Count this analysis in full?"
        confirm="Count in full"
        tone="danger"
        busy={write.isPending}
        disabled={!checked || query.isFetching}
        error={write.error}
        onConfirm={() => {
          if (!checked || query.isFetching || writing.current) return;
          writing.current = true;
          write.mutate(selected);
        }}
        onClose={() => setSelected(null)}
      >
        <p>
          <strong>{submitted.format(reservation.created * 1000)}</strong>
          <br />
          <InlineCode>{reservation.jobId}</InlineCode>
        </p>
        <p>This counts toward the original month. The analysis stays failed.</p>
        <Checkbox
          label="I checked the provider records"
          checked={checked}
          onCheckedChange={setChecked}
          disabled={write.isPending}
        />
        {write.isPending && <Pending />}
      </ConfirmDialog>
    );
  }
  return (
    <Task links title="Analysis review" onClose={close} busy={write.isPending}>
      <PrivateRead query={query}>
        {({ reservations, csrf }) =>
          reservations.length ? (
            <RowList label="Reservations to review" cells={{ last: true }}>
              {reservations.map((reservation) => (
                <ListRow
                  key={reservation.jobId}
                  className="list-row--wrap"
                  name={when(reservation.created)}
                  meta={reservation.jobId}
                  open={
                    <button
                      type="button"
                      aria-label={`Review reservation ${when(reservation.created)} · ${reservation.jobId}`}
                      onClick={() => {
                        write.reset();
                        setChecked(false);
                        setSelected({ reservation, csrf });
                      }}
                    >
                      {null}
                    </button>
                  }
                />
              ))}
            </RowList>
          ) : (
            <Empty
              action={
                <Button
                  disabled={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  Refresh
                </Button>
              }
            >
              Nothing to review
            </Empty>
          )
        }
      </PrivateRead>
    </Task>
  );
}
