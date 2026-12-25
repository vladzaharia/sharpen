import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Temporal } from "@js-temporal/polyfill";
import {
  Check,
  ChevronRight,
  CircleAlert,
  ListChecks,
  Minus,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ROLE_SLOT_COPY } from "../../../../src/copy";
import { dayAndTime } from "../../../../src/core/game-clock";
import type { InitStep } from "../../../../src/core/module-registry";
import { SECTIONS, type SectionField } from "../../../../src/core/sections";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { serversQuery } from "../../../client";
import { DiscordPicker } from "../../../settings/controls";
import { draftOf, fieldLabel, rendererOf } from "../../../settings/fields";
import { Button, Crest, Failure, Group, Switch } from "../../../ui";
import { useWrite } from "../../../use-write";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { DONE_NAMES, INIT_NAMES, slotLabel } from "./copy";
import { entryOf, type SetupData, setupQuery } from "./data";
import { Deck, SetupPlace } from "./parts";
import { leagueQuery } from "./reads";
import { IceSheet } from "./sheet";
import { Wired } from "./wired";

const listed = new Intl.ListFormat("en-US");
/** Without these roles a Captain and an Alternate are named on each team, so nothing is lost. */
const PER_PLAYER = ["team.captains", "team.alternates"];

/** When the weekly Ice Times post goes out for the first time. */
function firstPost(data: SetupData) {
  if (!data.modules.some((module) => module.id === "stick-puck" && module.on))
    return;
  const values = data.steps.find(
    (step) => step.module === "stick-puck" && step.id === "schedule",
  )?.values;
  const zone = String(
    data.steps.find((step) => step.module === "core" && step.id === "basics")
      ?.values.timeZone || DEFAULT_TIMEZONE,
  );
  const [day, hour] = [Number(values?.postDay), Number(values?.postHour)];
  if (!values || !Number.isInteger(day) || !Number.isInteger(hour)) return;
  const now = Temporal.Now.zonedDateTimeISO(zone);
  let post = now
    .add({ days: (day - (now.dayOfWeek % 7) + 7) % 7 })
    .withPlainTime({ hour });
  if (Temporal.ZonedDateTime.compare(post, now) <= 0)
    post = post.add({ days: 7 });
  return dayAndTime(
    post.epochMilliseconds / 1000,
    now.epochMilliseconds / 1000,
    zone,
  );
}

export function finished(data: SetupData) {
  return (
    !!data.finishedAt &&
    !data.steps.length &&
    !data.init.some((item) => item.status !== "done")
  );
}
export function findings(data: SetupData) {
  const check = data.init.find((item) => item.step === "check");
  return [
    ...Object.entries(check?.slots ?? {}).map(([slot, health]) => ({
      slot,
      health,
      role: !check?.roles && Object.hasOwn(ROLE_SLOT_COPY, slot),
    })),
    ...Object.entries(check?.roles ?? {}).map(([slot, health]) => ({
      slot,
      health,
      role: true,
    })),
  ].flatMap(({ slot, health, role }) => {
    if (health !== "missing" && health !== "cant-post") return [];
    const lost =
      ROLE_SLOT_COPY[slot as keyof typeof ROLE_SLOT_COPY]?.lost ?? "";
    // With no role set everyone can reserve, so there is nothing to report.
    if (role && (!lost || PER_PLAYER.includes(slot))) return [];
    const label = slotLabel(slot, role);
    if (!label) return [];
    const channel = check?.destinations?.[slot];
    const name = data.channels.find((choice) => choice.id === channel)?.name;
    const place = name ? `#${name}` : "its channel";
    const lacking = check?.lacking?.[slot];
    const section = SECTIONS.find((item) =>
      item.fields.some(
        (field) => field.slot === slot && (field.kind !== "channel") === role,
      ),
    );
    const field = section?.fields.find(
      (field) => field.slot === slot && (field.kind !== "channel") === role,
    );
    if (!field || !section) return [];
    if (
      field.module &&
      !data.modules.some((module) => module.id === field.module && module.on)
    )
      return [];
    return [
      {
        key: `${role}:${slot}`,
        health,
        label,
        // The one fact: what nobody can do without the role, or what Discord keeps from the bot.
        fact: role
          ? lost
          : health === "missing"
            ? "No channel that Sharpen can see"
            : lacking?.length
              ? `Sharpen lacks ${listed.format(lacking)} in ${place}`
              : `Sharpen can’t post in ${place}`,
        field,
        section: section.id,
      },
    ];
  });
}

export function Finish({
  data,
  onRun,
  onBack,
  way,
  step: count,
  approved,
  approve,
  dirty,
  setDirty,
}: {
  data: SetupData;
  onRun: () => void;
  onBack: (() => void) | null;
  way: ReactNode;
  step: string;
  approved: string | null;
  approve: (id: string | null) => void;
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const queryClient = useQueryClient();
  const write = useWrite(guild, data.csrf, "setup");
  const list = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  // A quick save can settle before React paints a pending state. Restore
  // focus from the actual result, including when the final button became a link.
  const [restore, focusResult] = useState<"next" | "done" | "error" | null>(
    null,
  );
  const [repair, setRepair] = useState<{
    field: SectionField;
    base: unknown;
  } | null>(null);
  const on = (id: string) => data.modules.some((m) => m.id === id && m.on);
  const leagues = useQuery({
    ...leagueQuery(guild),
    enabled: on("team"),
    retry: false,
  });
  const following = leagues.data?.teams.some((team) => team.source !== "none");
  const leagueStep = data.steps.find(
    (step) => step.module === "team" && step.id === "league",
  );
  const panel = on("sharpening")
    ? data.channels.find((item) => item.id === data.panelChannelId)
    : undefined;
  const state = (step: InitStep) =>
    data.init.find((item) => item.step === step);
  const panelState = state("panel");
  const rows: InitStep[] = [
    "members",
    ...(on("team") && following && leagueStep?.values.fetchScope !== "off"
      ? (["league"] as const)
      : []),
    ...(on("sharpening") && (panel || panelState) ? (["panel"] as const) : []),
    "check",
  ];
  const running =
    write.isPending || data.init.some((item) => item.status === "queued");
  const failed = data.init.some((item) => item.status === "failed");
  const complete = finished(data);
  const [weekly] = useState(() => firstPost(data));
  // What was pressed keeps its name until the work has stopped.
  const [pressed, press] = useState("Set up");
  const checked = state("check")?.status === "done" && !dirty && !failed;
  const ready = checked && !running;
  const problems = dirty && !complete ? [] : findings(data);
  const consent =
    !!panel && approved === panel.id && panelState?.status !== "done";
  const servers = useQuery(serversQuery());
  const server = servers.data?.servers.find((item) => item.id === guild);
  const stepFor = (field: SectionField) =>
    data.steps.find((step) => entryOf(step)?.fields.includes(field.id));
  const edit = (field: SectionField) => {
    write.reset();
    setRepair({ field, base: stepFor(field)?.values[field.id] });
  };
  const send = (payload: object, fix = false) => {
    if (running || sending.current) return;
    sending.current = true;
    onRun();
    write.mutate(payload, {
      onSuccess: (result) => {
        setRepair(null);
        setDirty(fix);
        focusResult(
          result.setup && finished({ ...data, ...result.setup })
            ? "done"
            : "next",
        );
        if (result.setup)
          queryClient.setQueryData<SetupData>(
            setupQuery(guild).queryKey,
            (previous) => ({ ...(previous ?? data), ...result.setup }),
          );
      },
      onSettled: () => {
        sending.current = false;
      },
      onError: () => {
        focusResult("error");
        void queryClient.invalidateQueries({
          queryKey: setupQuery(guild).queryKey,
        });
      },
    });
  };
  useEffect(() => {
    if (!restore || running || repair || !list.current) return;
    if (restore === "done" && !complete) return;
    if (restore === "error" && !write.error) return;
    focusResult(null);
    const active = document.activeElement;
    if (
      active &&
      !active.matches("body, main") &&
      !list.current.contains(active)
    )
      return;
    const target = list.current.querySelector<HTMLElement>(
      write.error ? ".failure" : '[data-focus="next"]',
    );
    if (!target) return;
    if (write.error) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [running, complete, restore, repair, write.error]);
  const submit = () => {
    press(action);
    send(
      ready
        ? { action: "setup-finish" }
        : {
            action: "setup-init",
            panel: consent,
            panelChannelId: consent ? panel?.id : undefined,
          },
    );
  };
  const close = () => {
    focusResult(null);
    setRepair(null);
    write.reset();
  };
  const env = { channels: data.channels, roles: data.roles, messages: null };
  const title = complete
    ? findings(data).length
      ? "Setup saved"
      : "Setup complete"
    : running
      ? "Final checks"
      : failed
        ? "Setup interrupted"
        : state("check")?.status === "done" && !dirty
          ? "Check results"
          : "Final checks";
  const action = failed
    ? "Try again"
    : checked
      ? "Finish"
      : state("check")
        ? "Recheck"
        : "Set up";
  const posts =
    weekly &&
    !["stick-puck.schedule", "stick-puck.dropIn"].every((slot) =>
      problems.some((item) => item.key === `false:${slot}`),
    ) ? (
      <li key="first">
        <strong>First Ice Times post</strong>
        <span className="office-setup__when">{weekly}</span>
      </li>
    ) : null;
  const attention = problems.length > 0 && (
    <Group
      name="Needs attention"
      fact={problems.length}
      action={
        checked &&
        !complete &&
        problems.some((item) => item.health === "cant-post") && (
          <Button
            disabled={running}
            onClick={() => send({ action: "setup-init" })}
          >
            Recheck
          </Button>
        )
      }
    >
      <ul className="office-setup__faults">
        {problems.map(({ key, label, fact, field, section }) => {
          const fix =
            field.kind === "channel" ? "Change channel" : "Change role";
          return (
            <li key={key}>
              <strong>{label}</strong>
              <span>{fact}</span>
              {stepFor(field) && !complete ? (
                <Button
                  aria-label={`${fix}: ${label}`}
                  disabled={running}
                  onClick={() => edit(field)}
                >
                  {fix}
                </Button>
              ) : (
                <Link
                  className="button"
                  aria-label={`${fix}: ${label}`}
                  to="/settings/$section"
                  params={{ section }}
                  search={scopedSearch(search, guild, {
                    part: section === "ice-times" ? "posts" : undefined,
                  })}
                >
                  {fix}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </Group>
  );
  const next = [
    on("team") && {
      label: leagues.data?.teams.length ? "Open teams" : "Add team",
      to: "/teams" as const,
    },
    on("sharpening") && { label: "Sessions", to: "/sessions" as const },
    !data.modules.some((m) => m.on) && {
      label: "Open settings",
      to: "/settings" as const,
    },
  ].filter((item) => !!item);
  const step = repair && stepFor(repair.field);
  const renderer = repair && rendererOf(repair.field);
  return (
    <SetupPlace
      id="finish"
      title={title}
      sign={<ListChecks aria-hidden />}
      step={complete ? undefined : count}
    >
      {!complete && way}
      <div ref={list} className="office-setup__body" aria-live="polite">
        {complete ? (
          <IceSheet>
            {server && (
              <Crest
                team={{ name: server.name, logoUrl: server.icon }}
                size={96}
                decorative
              />
            )}
          </IceSheet>
        ) : (
          <ul className="office-setup__checks">
            {rows.map((key) => {
              const item = state(key);
              const optional =
                key === "panel" && panel && item?.status !== "done" && !checked;
              // No tick while a role or channel still needs a hand.
              const unfixed = key === "check" && problems.length > 0;
              const done =
                item?.status === "done" &&
                (!dirty || key !== "check") &&
                !unfixed;
              const skipped = key === "panel" && checked && !done;
              const working = item?.status === "queued";
              // Nothing has happened yet, so no sign says that something did.
              const Sign = working
                ? RotateCw
                : done
                  ? Check
                  : item?.status === "failed"
                    ? CircleAlert
                    : unfixed
                      ? TriangleAlert
                      : skipped
                        ? Minus
                        : null;
              return (
                <li
                  key={key}
                  data-state={
                    done
                      ? "done"
                      : unfixed
                        ? "unfixed"
                        : (item?.status ?? "todo")
                  }
                >
                  {Sign && <Sign aria-hidden size={20} />}
                  {optional ? (
                    <Switch
                      label={
                        <span className="office-setup__choice">
                          <strong>
                            {INIT_NAMES.panel} in #{panel.name}
                          </strong>
                          <small>Players reserve sharpening there</small>
                        </span>
                      }
                      checked={consent}
                      disabled={running}
                      onCheckedChange={(on) => {
                        approve(on ? panel.id : null);
                        write.reset();
                      }}
                    />
                  ) : (
                    <strong>
                      {done || (unfixed && item?.status === "done")
                        ? DONE_NAMES[key]
                        : skipped
                          ? "No booking panel"
                          : INIT_NAMES[key]}
                    </strong>
                  )}
                  {working && (
                    <span className="office-setup__when" role="status">
                      Working
                    </span>
                  )}
                  {item?.status === "failed" && (
                    <p>{item.error || "Try again"}</p>
                  )}
                </li>
              );
            })}
            {checked && posts}
          </ul>
        )}
        {complete && posts && <ul className="office-setup__checks">{posts}</ul>}
        {attention}
        {complete && (
          <nav className="office-setup__next" aria-label="Next">
            {next.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                search={scopedSearch(search, guild)}
              >
                {item.label}
                <ChevronRight aria-hidden size={18} />
              </Link>
            ))}
            {on("stick-puck") && (
              <Link
                to="/settings/$section"
                params={{ section: "ice-times" }}
                search={scopedSearch(search, guild, { part: "rinks" })}
              >
                Choose rinks
                <ChevronRight aria-hidden size={18} />
              </Link>
            )}
          </nav>
        )}
        <Wired />
        {write.error && !repair && <Failure error={write.error} />}
        <Deck>
          {onBack && !complete && !running && (
            <Button onClick={onBack}>Back</Button>
          )}
          <span />
          {complete ? (
            <Link
              className="button button--primary"
              data-focus="next"
              to="/dashboard"
              search={scopedSearch(search, guild)}
            >
              Open Front Office
            </Link>
          ) : (
            <Button
              variant="primary"
              data-focus="next"
              disabled={running}
              onClick={submit}
            >
              {running ? pressed : action}
            </Button>
          )}
        </Deck>
      </div>
      {repair && step && renderer && (
        <DiscordPicker
          field={repair.field}
          label={fieldLabel(repair.field) ?? "Setting"}
          env={env}
          draft={draftOf(repair.base, renderer, env)}
          busy={write.isPending}
          close={close}
          action="Save"
          error={write.error && <Failure error={write.error} />}
          commit={(value) =>
            send(
              {
                action: "setup-step",
                module: step.module,
                step: step.id,
                values: { [repair.field.id]: value },
                base: { [repair.field.id]: repair.base ?? "" },
              },
              true,
            )
          }
        />
      )}
    </SetupPlace>
  );
}
