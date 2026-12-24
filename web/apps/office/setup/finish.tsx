import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import {
  Check,
  ChevronRight,
  CircleDashed,
  ListChecks,
  Minus,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  ROLE_SLOT_COPY,
  SLOT_BADGE,
  UNKNOWN_CHANNEL,
} from "../../../../src/copy";
import type { InitStep } from "../../../../src/core/module-registry";
import { SECTIONS, type SectionField } from "../../../../src/core/sections";
import { serversQuery } from "../../../client";
import { DiscordPicker } from "../../../settings/controls";
import { draftOf, fieldLabel, rendererOf } from "../../../settings/fields";
import {
  Button,
  Crest,
  Failure,
  Group,
  InFlight,
  StatusBadge,
} from "../../../ui";
import { useWrite } from "../../../use-write";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { INIT_NAMES, slotLabel } from "./copy";
import { entryOf, type SetupData, setupQuery } from "./data";
import { Deck, SetupPlace } from "./parts";
import { leagueQuery } from "./reads";
import { IceSheet } from "./sheet";
import { Wired } from "./wired";

const doneNames: Record<InitStep, string> = {
  members: "Members loaded",
  league: "League update requested",
  panel: "Panel requested",
  check: "Channels and roles checked",
};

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
    // With no role set everyone can reserve, so there is nothing to report.
    if (role && slot === "sharpening.reserve") return [];
    const label = slotLabel(slot, role);
    if (!label) return [];
    const channel = !role && check?.destinations?.[slot];
    const name =
      channel && data.channels.find((choice) => choice.id === channel)?.name;
    const target = channel ? ` · ${name ? `#${name}` : UNKNOWN_CHANNEL}` : "";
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
        label: label + target,
        // A role that is not set is named with what nobody can do without it.
        missed: role
          ? ROLE_SLOT_COPY[slot as keyof typeof ROLE_SLOT_COPY]?.lost
          : undefined,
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
  const submit = () =>
    send(
      ready
        ? { action: "setup-finish" }
        : {
            action: "setup-init",
            panel: consent,
            panelChannelId: consent ? panel?.id : undefined,
          },
    );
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
    : failed
      ? "Setup interrupted"
      : state("check")?.status === "done" && !dirty
        ? "Check results"
        : "Final checks";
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
        {problems.map(({ key, label, missed, health, field, section }) => {
          const fix =
            field.kind === "channel" ? "Change channel" : "Change role";
          return (
            <li key={key}>
              <strong>{label}</strong>
              {missed && <small>{missed}</small>}
              <StatusBadge status={health as keyof typeof SLOT_BADGE}>
                {SLOT_BADGE[health as keyof typeof SLOT_BADGE]}
              </StatusBadge>
              {stepFor(field) && !complete ? (
                <Button
                  variant="quiet"
                  aria-label={`${fix}: ${label}`}
                  disabled={running}
                  onClick={() => edit(field)}
                >
                  {fix}
                </Button>
              ) : (
                <Link
                  className="button button--quiet"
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
              const Sign = done
                ? Check
                : item?.status === "failed"
                  ? X
                  : skipped || unfixed
                    ? Minus
                    : CircleDashed;
              return (
                <li
                  key={key}
                  data-state={
                    done ? "done" : unfixed ? "todo" : (item?.status ?? "todo")
                  }
                >
                  <Sign aria-hidden size={20} />
                  {optional ? (
                    <label>
                      <strong>
                        {INIT_NAMES.panel} in #{panel.name}
                      </strong>
                      <input
                        type="checkbox"
                        checked={consent}
                        disabled={running}
                        onChange={(event) => {
                          approve(event.target.checked ? panel.id : null);
                          write.reset();
                        }}
                      />
                    </label>
                  ) : (
                    <strong>
                      {done || (unfixed && item?.status === "done")
                        ? doneNames[key]
                        : skipped
                          ? "Panel skipped"
                          : INIT_NAMES[key]}
                    </strong>
                  )}
                  {item?.status === "queued" && <InFlight>Working</InFlight>}
                  {item?.status === "failed" && (
                    <>
                      <StatusBadge status="failed" />
                      {item.error && <p>{item.error}</p>}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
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
              {failed
                ? "Try again"
                : checked
                  ? "Finish"
                  : state("check")
                    ? "Recheck"
                    : "Set up"}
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
