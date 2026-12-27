import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  DataTable,
  DateField,
  Field,
  Form,
  toast,
} from "../../../../packages/ui/src";
import {
  type AppVersion,
  dayAhead,
  type Minimum,
} from "../../../../src/core/app-versions";
import { dayOfDate, today } from "../../../../src/core/game-clock";
import { get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { accessRefused } from "../../../query-client";
import { Task } from "../../../shell/side";
import { Sign } from "../../../shell/sign";
import { newestWords } from "./days";
import { Facts, Screen } from "./parts";

type Read = { csrf: string; apps: AppVersion[] };
export const APPS_KEY = ["platform", "apps"];

export const systemName = (system: AppVersion["system"]) =>
  system === "iOS" ? "iPhone and iPad" : "Android";
/** The one Android minimum covers Google Play, F-Droid and our own download. */
const systemLabel = (system: AppVersion["system"]) =>
  system === "Android" ? "Android, every store" : systemName(system);
const id = (row: AppVersion) => `${row.app} ${row.system}`;
export const minimumWords = (minimum: Minimum | null) => {
  if (!minimum) return "Any version";
  const { build, day, held } = minimum;
  if (!day || !dayAhead(day)) return `Build ${build} and newer`;
  const from = `from ${dayOfDate(day, null)}`;
  return held
    ? `Build ${held} and newer, ${build} ${from}`
    : `Build ${build} ${from}`;
};
export function VersionsPage() {
  const query = useQuery({
    refetchOnWindowFocus: "always",
    queryKey: APPS_KEY,
    queryFn: ({ signal }) => get<Read>("/api/platform/apps", { signal }),
  });
  return (
    <Screen title="App versions" sign={<Sign of="appVersions" />}>
      <PrivateRead query={query} what="app versions">
        {(read) => <Versions {...read} />}
      </PrivateRead>
    </Screen>
  );
}

export function Versions({ csrf, apps }: Read) {
  const [open, setOpen] = useState<string>();
  const row = apps.find((item) => id(item) === open);
  return (
    <>
      <div className="platform-accounts platform-versions">
        <DataTable
          label="App versions"
          size={10000}
          columns={[
            { key: "app", label: "App" },
            { key: "allowed", label: "Allowed", width: "34%" },
            { key: "newest", label: "Newest", width: "34%" },
          ]}
          rows={apps.map((item) => ({
            id: id(item),
            name: `${item.app} ${systemLabel(item.system)}`,
            current: id(item) === open,
            cells: [
              <span key="app">
                <b>{item.app}</b> {systemLabel(item.system)}
              </span>,
              <span key="allowed">
                <span className="platform-phone">Allowed: </span>
                {minimumWords(item.minimum)}
              </span>,
              <span key="newest">
                <span className="platform-phone">Newest: </span>
                {newestWords(item)}
              </span>,
            ],
          }))}
          onOpen={(chosen) => setOpen(String(chosen))}
        />
      </div>
      {row && (
        <Versioned
          key={open}
          csrf={csrf}
          row={row}
          close={() => setOpen(undefined)}
        />
      )}
    </>
  );
}

type Write =
  | {
      path: "";
      body: {
        app: string;
        system: string;
        to: Minimum | null;
        seen: Minimum | null;
      };
    }
  | {
      path: "/newest";
      body: { app: string; build: number; seen: number | null };
    };

function Versioned({
  csrf,
  row,
  close,
}: {
  csrf: string;
  row: AppVersion;
  close: () => void;
}) {
  const client = useQueryClient();
  const { app, system, minimum, newest } = row;
  const [build, setBuild] = useState(String(minimum?.build ?? ""));
  const planned = minimum?.day && dayAhead(minimum.day) ? minimum.day : null;
  const [day, setDay] = useState(planned ?? "");
  const [seenBuild, setSeenBuild] = useState(String(newest ?? ""));
  const [asked, ask] = useState<{ to: Minimum | null }>();
  const [raised, raise] = useState<number>();
  const sending = useRef(false);
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: APPS_KEY }),
      client.invalidateQueries({ queryKey: ["platform", "audit"] }),
    ]);
  const send = ({ path, body }: Write) =>
    post<{ saved: true }>(`/api/platform/apps${path}`, "", csrf, body);
  const write = useMutation({
    gcTime: 0,
    mutationFn: send,
    onSuccess: async (_, sent) => {
      await refresh();
      if (sent.path === "/newest") {
        raise(undefined);
        toast("Newest build corrected", "success", "platform:apps");
        return;
      }
      const { to, seen } = sent.body;
      close();
      const dropped = planned && to && !to.day && to.build === seen?.held;
      const said = dropped
        ? "Plan dropped"
        : to
          ? "Minimum set"
          : "Minimum removed";
      toast(said, "success", {
        scope: "platform:apps",
        undo: () =>
          void send({ path: "", body: { ...sent.body, to: seen, seen: to } })
            .then(() => toast("Put back", "success", "platform:apps"))
            .catch((error: Error) =>
              toast(error.message, "error", "platform:apps"),
            )
            .finally(refresh),
      });
    },
    onError: async (error) => {
      if (accessRefused(error)) {
        close();
        await client.resetQueries({ queryKey: ["platform"] });
      } else await refresh();
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const submit = (request: Write) => {
    if (sending.current) return;
    sending.current = true;
    write.mutate(request);
  };
  const who = `${app} on ${systemName(system)}`;
  const held = planned ? (minimum?.held ?? null) : null;
  const inForce = planned ? held : (minimum?.build ?? null);
  const sendNewest = (next: number) =>
    submit({ path: "/newest", body: { app, build: next, seen: newest } });
  if (raised !== undefined)
    return (
      <ConfirmDialog
        title={`Newest ${app} build ${raised}?`}
        confirm={`Set build ${raised}`}
        cancel="Back"
        tone="primary"
        busy={write.isPending}
        error={write.error}
        onClose={() => {
          write.reset();
          raise(undefined);
        }}
        onConfirm={() => sendNewest(raised)}
      />
    );
  if (asked) {
    const { to } = asked;
    const later = to?.day && dayAhead(to.day) ? to.day : null;
    // Taking back the planned build alone leaves the one in force.
    const drop = held !== null && to?.build === held && !to.day;
    return (
      <ConfirmDialog
        title={
          drop
            ? `Drop build ${minimum?.build} from ${dayOfDate(planned ?? "", null)}?`
            : to
              ? `Require ${app} build ${to.build}?`
              : `Remove the ${app} minimum?`
        }
        confirm={
          drop
            ? `Drop ${minimum?.build}`
            : to
              ? "Set minimum"
              : "Remove minimum"
        }
        cancel="Back"
        tone={to && !later && !drop ? "danger" : "primary"}
        busy={write.isPending}
        error={write.error}
        onClose={() => {
          write.reset();
          ask(undefined);
        }}
        onConfirm={() =>
          submit({
            path: "",
            body: { app, system, to, seen: minimum },
          })
        }
      >
        {drop ? (
          <p>Build {held} and newer stays required.</p>
        ) : !to ? (
          <p>Everyone can use {who} again within a minute.</p>
        ) : later ? (
          <p>
            {inForce !== null && `Build ${inForce} stays required until then. `}
            From {dayOfDate(later, null)}, people with an older {who} must
            update before they can go on. Until then they see “Update by{" "}
            {dayOfDate(later, null)}”.
          </p>
        ) : (
          <p>
            Now, people with an older {who} must update before they can go on,
            signed in or not.
          </p>
        )}
        {to && !drop && (
          <p>
            Check that every store has build {to.build}.
            {system === "Android" && " Google Play and F-Droid can take days."}
          </p>
        )}
      </ConfirmDialog>
    );
  }
  return (
    <Task
      links
      title={app}
      fact={systemLabel(system)}
      onClose={close}
      footer={
        <>
          {minimum && (
            <Button onClick={() => ask({ to: null })}>Remove minimum</Button>
          )}
          {held !== null && (
            <Button onClick={() => ask({ to: { build: held, day: null } })}>
              Drop {minimum?.build}
            </Button>
          )}
          <Button
            type="submit"
            form="platform-minimum"
            variant="primary"
            disabled={newest === null}
          >
            Review
          </Button>
        </>
      }
    >
      <Facts
        items={[
          ["Allowed now", minimumWords(minimum)],
          ["Newest", newestWords(row)],
        ]}
      />
      <Form
        id="platform-minimum"
        onSubmit={(event) => {
          event.preventDefault();
          ask({ to: { build: Number(build), day: day || null } });
        }}
      >
        <Field label="Oldest build">
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={newest ?? undefined}
            step={1}
            required
            disabled={newest === null}
            value={build}
            onChange={(event) => setBuild(event.target.value)}
          />
        </Field>
        <DateField
          label="From"
          value={day}
          min={today().toString()}
          disabled={newest === null}
          onValueChange={setDay}
        />
      </Form>
      {system === "iOS" && newest !== null && (
        <Form
          onSubmit={(event) => {
            event.preventDefault();
            const next = Number(seenBuild);
            if (next > newest) raise(next);
            else sendNewest(next);
          }}
        >
          <Field label="Newest build">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              required
              value={seenBuild}
              onChange={(event) => setSeenBuild(event.target.value)}
            />
          </Field>
          {write.error && <p role="alert">{write.error.message}</p>}
          <Button type="submit" disabled={write.isPending}>
            Correct
          </Button>
        </Form>
      )}
    </Task>
  );
}
