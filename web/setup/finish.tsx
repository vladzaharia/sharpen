import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ChevronLeft, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ROLE_SLOT_COPY, SLOT_BADGE, UNKNOWN_CHANNEL } from "../../src/copy";
import type { InitStep } from "../../src/core/module-registry";
import { leagueSourcesQuery } from "../settings/league-source";
import { Button, Failure, InFlight, StatusBadge } from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { INIT_NAMES, slotLabel } from "./copy";
import { type SetupData, setupQuery } from "./data";

/** The last page: what initialising does, its progress, and the way out. */
export function Finish({
  data,
  onRun,
  onBack,
}: {
  data: SetupData;
  onRun: () => void;
  onBack?: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const queryClient = useQueryClient();
  const write = useWrite(guild, data.csrf, "setup");
  const list = useRef<HTMLDivElement>(null);
  const restore = useRef(false);
  const send = (payload: object) => {
    restore.current = true;
    write.mutate(payload as never, {
      onSuccess: (result) => {
        if (result.setup)
          queryClient.setQueryData(setupQuery(guild).queryKey, {
            ...data,
            ...result.setup,
          });
      },
    });
  };
  const leagues = useQuery({ ...leagueSourcesQuery(guild), retry: false });
  const following = leagues.data?.teams.some((team) => team.source !== "none");
  const [panel, setPanel] = useState(true);
  const on = (id: string) => data.modules.some((m) => m.id === id && m.on);
  const value = (step: string, id: string) =>
    data.steps.find((item) => `${item.module}/${item.id}` === step)?.values[id];
  const panelId = (value("sharpening/channels", "panelChannelId") ??
    value("sharpening/channels", "announcementChannelId")) as
    | string
    | undefined;
  const panelName = data.channels.find((item) => item.id === panelId)?.name;
  const rows: InitStep[] = [
    "members",
    ...(on("team") && following && value("team/league", "fetchScope") !== "off"
      ? (["league"] as const)
      : []),
    ...(on("sharpening") && panelName ? (["panel"] as const) : []),
    "check",
  ];
  const state = (step: InitStep) =>
    data.init.find((item) => item.step === step);
  const running =
    write.isPending || data.init.some((i) => i.status === "queued");
  const failed = data.init.some((item) => item.status === "failed");
  const finished = Boolean(data.finishedAt) && !running && !failed;
  // Every row answered: only the finish is left.
  const initialised =
    !running && !failed && rows.every((step) => state(step)?.status === "done");
  // Submitting disables the current control. Return to the next decision after the response.
  useEffect(() => {
    const panel = list.current;
    if (!panel || !restore.current || running) return;
    if (!failed && !finished && !initialised && !write.error) return;
    restore.current = false;
    const focused = document.activeElement;
    if (focused && !focused.matches("body, main") && !panel.contains(focused))
      return;
    const target = panel.querySelector<HTMLElement>(
      write.error
        ? ".failure"
        : failed
          ? ".setup-checks button"
          : finished
            ? ".setup-actions a"
            : ".setup-actions .button--primary",
    );
    if (!target) return;
    if (write.error) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    if (write.error) {
      // With enlarged text, WebKit can resolve the page's scroll padding
      // against the original font size. Use the rendered header instead.
      const header = document
        .querySelector(".app-header")
        ?.getBoundingClientRect();
      window.scrollBy({
        top: target.getBoundingClientRect().top - (header?.bottom ?? 0) - 8,
        behavior: "instant",
      });
    } else target.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [running, failed, initialised, finished, write.error]);
  const check = state("check");
  const problems = [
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
    return [{ key: `${role}:${slot}`, health, label: label + target }];
  });
  const run = () => {
    onRun();
    send({ action: "setup-init", panel: panel && rows.includes("panel") });
  };
  const finish = () => {
    onRun();
    send({ action: "setup-finish" });
  };

  return (
    <div className="settings-groups" ref={list}>
      <div className="record-list setup-checks" aria-live="polite">
        {rows.map((step) => {
          const item = state(step);
          return (
            <div
              className={`record${item?.status === "done" ? " rail" : ""}`}
              key={step}
              data-state={item?.status === "done" ? "done" : undefined}
            >
              {step === "panel" && !item ? (
                <label className="record-label">
                  <span className="check-row">
                    <input
                      type="checkbox"
                      checked={panel}
                      disabled={running}
                      onChange={(event) => setPanel(event.target.checked)}
                    />
                    {INIT_NAMES.panel} in #{panelName}
                  </span>
                </label>
              ) : (
                <div className="record-label">
                  <strong>{INIT_NAMES[step]}</strong>
                  {item?.status === "failed" && item.error && (
                    <span>{item.error}</span>
                  )}
                </div>
              )}
              {item?.status === "queued" && <InFlight>Working</InFlight>}
              {item?.status === "failed" && (
                <>
                  <StatusBadge status="failed" />
                  <Button disabled={running} onClick={run}>
                    <RotateCw size={16} aria-hidden /> Retry
                  </Button>
                </>
              )}
            </div>
          );
        })}
        {problems.map(({ key, label, health }) => (
          <div className="record" key={key}>
            <div className="record-label">
              <strong>{label}</strong>
            </div>
            <StatusBadge status={health as keyof typeof SLOT_BADGE}>
              {SLOT_BADGE[health as keyof typeof SLOT_BADGE]}
            </StatusBadge>
          </div>
        ))}
      </div>
      {write.error && <Failure error={write.error} />}
      <div className="actions setup-actions">
        {onBack && (
          <Button disabled={running} onClick={onBack}>
            <ChevronLeft size={16} aria-hidden /> Back
          </Button>
        )}
        <div className="setup-actions__end">
          {finished ? (
            <Link
              className="button button--primary"
              to="/dashboard"
              search={scopedSearch(search, guild)}
            >
              Open dashboard
            </Link>
          ) : (
            <Button
              variant="primary"
              disabled={running || failed}
              onClick={initialised ? finish : run}
            >
              {initialised ? "Finish" : "Set up"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
