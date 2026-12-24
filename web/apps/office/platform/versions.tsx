import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  DateField,
  Field,
  Form,
  toast,
} from "../../../../packages/ui/src";
import {
  type AppVersion,
  type Minimum,
  startOfDay,
} from "../../../../src/core/app-versions";
import { get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { accessRefused } from "../../../query-client";
import { Task } from "../../../shell/side";
import { Sign } from "../../../shell/sign";
import { day as dayOf } from "./days";
import { Facts, Screen } from "./parts";

type Read = { csrf: string; apps: AppVersion[] };
export const APPS_KEY = ["platform", "apps"];

export const systemName = (system: AppVersion["system"]) =>
  system === "iOS" ? "iPhone and iPad" : "Android";
const id = (row: AppVersion) => `${row.app} ${row.system}`;
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
  }).format(new Date());
/** "Jan 12" for a stored day, which is read at its own noon so no timezone moves it. */
export const shortDay = (day: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`));
const ahead = (day: string | null) =>
  Boolean(day) && Date.now() < startOfDay(day ?? "");

export const minimumWords = (minimum: Minimum | null) => {
  if (!minimum) return "Any version";
  const { build, day } = minimum;
  if (day && ahead(day)) return `Build ${build} from ${shortDay(day)}`;
  return `Build ${build} and newer`;
};
const newestWords = ({ system, newest, seenAt }: AppVersion) => {
  if (newest === null)
    return system === "iOS"
      ? `Open the newest one on your iPhone while signed in`
      : "Newest build unavailable";
  return seenAt
    ? `Newest build ${newest}, seen ${dayOf(seenAt)}`
    : `Newest build ${newest}`;
};

export function VersionsPage() {
  const query = useQuery({
    refetchOnWindowFocus: "always",
    queryKey: APPS_KEY,
    queryFn: ({ signal }) => get<Read>("/api/platform/apps", { signal }),
  });
  return (
    <Screen title="App versions" sign={<Sign of="appVersions" />}>
      <PrivateRead query={query}>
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
      <ul className="platform-versions">
        {apps.map((item) => (
          <li key={id(item)}>
            <button type="button" onClick={() => setOpen(id(item))}>
              <span>
                <b>{item.app}</b> {systemName(item.system)}
              </span>
              <span>{minimumWords(item.minimum)}</span>
              <span className="platform-versions-newest">
                {newestWords(item)}
              </span>
            </button>
          </li>
        ))}
      </ul>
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
  const [day, setDay] = useState(minimum?.day ?? "");
  const [seenBuild, setSeenBuild] = useState(String(newest ?? ""));
  const [asked, ask] = useState<{ to: Minimum | null }>();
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
        toast("Newest build corrected", "success", "platform:apps");
        return;
      }
      const { to, seen } = sent.body;
      close();
      toast(to ? "Minimum set" : "Minimum removed", "success", {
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
  if (asked) {
    const { to } = asked;
    const later = to?.day && ahead(to.day) ? to.day : null;
    return (
      <ConfirmDialog
        title={
          to
            ? `Require ${app} build ${to.build}?`
            : `Remove the ${app} minimum?`
        }
        confirm={to ? "Set minimum" : "Remove minimum"}
        cancel="Back"
        tone={to && !later ? "danger" : "primary"}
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
        {!to ? (
          <p>Everyone can use {who} again within a minute.</p>
        ) : later ? (
          <p>
            From {shortDay(later)}, people with an older {who} must update
            before they can go on. Until then they see “Update by{" "}
            {shortDay(later)}”.
          </p>
        ) : (
          <p>
            Now, people with an older {who} must update before they can go on,
            signed in or not.
          </p>
        )}
        {to && (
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
      fact={systemName(system)}
      onClose={close}
      footer={
        <>
          {minimum && (
            <Button onClick={() => ask({ to: null })}>Remove minimum</Button>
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
          min={today()}
          disabled={newest === null}
          onValueChange={setDay}
        />
      </Form>
      {system === "iOS" && newest !== null && (
        <Form
          onSubmit={(event) => {
            event.preventDefault();
            submit({
              path: "/newest",
              body: { app, build: Number(seenBuild), seen: newest },
            });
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
