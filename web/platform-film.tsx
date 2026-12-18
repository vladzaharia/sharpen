import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type {
  FilmCharge,
  FilmConfirmation,
  FilmResult,
} from "../src/platform-film";
import { DEFAULT_TIMEZONE } from "../src/zones";
import { ApiError, get, post } from "./client";
import { ListRow, RowList } from "./list";
import { PrivateRead } from "./platform-read";
import { accessLost } from "./query-client";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Empty,
  Modal,
  Pending,
  toast,
  when,
} from "./ui";

type Read = { csrf: string; charges: FilmCharge[] };
type Selection = { charge: FilmCharge; csrf: string };
const submitted = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "long",
  timeZone: DEFAULT_TIMEZONE,
});
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 6,
});
const amount = (c: FilmCharge) => `${usd.format(c.maxMicros / 1_000_000)} USD`;

/** Load the operator-only ledger only while its server action is open. */
export function FilmCharges({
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
    mutationFn: ({ charge, csrf }: Selection) =>
      post<FilmResult>(path, "", csrf, {
        ...charge,
        confirmed: true,
      } satisfies FilmConfirmation),
    onSuccess: ({ status }) => {
      close();
      toast(
        status === "duplicate"
          ? "Charge already closed."
          : "Full amount counted.",
        "neutral",
        scope,
      );
      void client.invalidateQueries({ queryKey: ["platform", "audit"] });
    },
    onError: async (error) => {
      if (accessLost(error)) {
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

  // A changed grant or a changed amount requires a fresh selection.
  const current =
    selected &&
    query.isSuccess &&
    query.data.csrf === selected.csrf &&
    query.data.charges.some(
      (c) =>
        c.jobId === selected.charge.jobId &&
        c.created === selected.charge.created &&
        c.maxMicros === selected.charge.maxMicros,
    );
  useEffect(() => {
    if (selected && !current) setSelected(null);
  }, [current, selected]);
  if (selected && current) {
    const { charge } = selected;
    return (
      <ConfirmDialog
        title={`Count the full ${amount(charge)}?`}
        confirm="Count full amount"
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
          {submitted.format(charge.created * 1000)} · {charge.jobId}
        </p>
        <p>
          Count the maximum against the original month’s budget. The analysis
          stays failed. No refund or retry.
        </p>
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
    <Modal title="Analysis charges" onClose={close} busy={write.isPending}>
      <PrivateRead query={query}>
        {({ charges, csrf }) =>
          charges.length ? (
            <RowList label="Unresolved charges" cells={{ last: true }}>
              {charges.map((charge) => (
                <ListRow
                  key={charge.jobId}
                  className="list-row--wrap"
                  name={`${amount(charge)} · ${when(charge.created)}`}
                  meta={charge.jobId}
                  open={
                    <button
                      type="button"
                      onClick={() => {
                        write.reset();
                        setChecked(false);
                        setSelected({ charge, csrf });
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
              No unresolved charges.
            </Empty>
          )
        }
      </PrivateRead>
    </Modal>
  );
}
