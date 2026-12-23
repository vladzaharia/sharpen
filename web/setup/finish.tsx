import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ROLE_SLOT_COPY, SLOT_BADGE, UNKNOWN_CHANNEL } from "../../src/copy";
import type { InitStep } from "../../src/core/module-registry";
import { SECTIONS, type SectionField } from "../../src/core/sections";
import { leagueSourcesQuery } from "../apps/office/settings-sections/league-data";
import { DiscordPicker } from "../settings/controls";
import { draftOf, fieldLabel, rendererOf } from "../settings/fields";
import { Button, Failure, InFlight, StatusBadge } from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { INIT_NAMES, slotLabel } from "./copy";
import { entryOf, type SetupData, setupQuery } from "./data";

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
  approved,
  approve,
  dirty,
  setDirty,
}: {
  data: SetupData;
  onRun: () => void;
  onBack?: () => void;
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
    ...leagueSourcesQuery(guild),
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
      write.error ? ".failure" : ".setup-actions .button--primary",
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
  const step = repair && stepFor(repair.field);
  const renderer = repair && rendererOf(repair.field);
  return (
    <div ref={list} className="setup-content">
      <div className="setup-checks" aria-live="polite">
        {!complete && (
          <div className="setting-list">
            {rows.map((key) => {
              const item = state(key);
              const optional =
                key === "panel" && panel && item?.status !== "done" && !checked;
              return (
                <div className="setup-check" key={key}>
                  {optional ? (
                    <label className="setup-consent">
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
                      {item?.status === "done" && (!dirty || key !== "check")
                        ? doneNames[key]
                        : key === "panel" && checked
                          ? "Panel skipped"
                          : INIT_NAMES[key]}
                    </strong>
                  )}
                  {item?.status === "queued" && <InFlight>Working</InFlight>}
                  {item?.status === "failed" && (
                    <>
                      <StatusBadge status="failed" />
                      {item.error && (
                        <span className="setup-problem">{item.error}</span>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {problems.length > 0 && (
          <section className="setup-section">
            <header className="panel-heading">
              <h2>Needs attention</h2>
              {checked &&
                !complete &&
                problems.some((item) => item.health === "cant-post") && (
                  <Button
                    disabled={running}
                    onClick={() => send({ action: "setup-init" })}
                  >
                    Recheck
                  </Button>
                )}
            </header>
            <div className="setting-list">
              {problems.map(({ key, label, health, field, section }) => {
                const content = (
                  <>
                    <strong>{label}</strong>
                    <StatusBadge status={health as keyof typeof SLOT_BADGE}>
                      {SLOT_BADGE[health as keyof typeof SLOT_BADGE]}
                    </StatusBadge>
                    <ChevronRight size={16} aria-hidden />
                  </>
                );
                return stepFor(field) && !complete ? (
                  <button
                    key={key}
                    className="setting-value"
                    type="button"
                    disabled={running}
                    onClick={() => edit(field)}
                  >
                    {content}
                  </button>
                ) : (
                  <Link
                    key={key}
                    className="setting-value"
                    to="/settings/$section"
                    params={{ section }}
                    search={scopedSearch(search, guild, {
                      part: section === "ice-times" ? "posts" : undefined,
                    })}
                  >
                    {content}
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </div>
      {complete && (
        <div className="setup-next">
          {on("team") && (
            <Link
              className="setting-value"
              to="/teams"
              search={scopedSearch(search, guild)}
            >
              <strong>
                {leagues.data?.teams.length ? "Open teams" : "Add team"}
              </strong>
              <ChevronRight size={16} aria-hidden />
            </Link>
          )}
          {on("sharpening") && (
            <Link
              className="setting-value"
              to="/sessions"
              search={scopedSearch(search, guild)}
            >
              <strong>Sessions</strong>
              <ChevronRight size={16} aria-hidden />
            </Link>
          )}
          {on("stick-puck") && (
            <Link
              className="setting-value"
              to="/settings/$section"
              params={{ section: "ice-times" }}
              search={scopedSearch(search, guild, { part: "rinks" })}
            >
              <strong>Choose rinks</strong>
              <ChevronRight size={16} aria-hidden />
            </Link>
          )}
          {!data.modules.some((m) => m.on) && (
            <Link
              className="setting-value"
              to="/settings"
              search={scopedSearch(search, guild)}
            >
              <strong>Open settings</strong>
              <ChevronRight size={16} aria-hidden />
            </Link>
          )}
        </div>
      )}
      {write.error && !repair && <Failure error={write.error} />}
      <div className="setup-actions">
        {onBack && !complete && (
          <Button variant="quiet" disabled={running} onClick={onBack}>
            Back
          </Button>
        )}
        {complete ? (
          <Link
            className="button button--primary"
            to="/dashboard"
            search={scopedSearch(search, guild)}
          >
            Open Home
          </Link>
        ) : (
          <Button variant="primary" disabled={running} onClick={submit}>
            {failed
              ? "Try again"
              : checked
                ? "Finish"
                : state("check")
                  ? "Recheck"
                  : "Set up"}
          </Button>
        )}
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
    </div>
  );
}
