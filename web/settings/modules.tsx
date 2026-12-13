import { useQueryClient } from "@tanstack/react-query";
import { type ParsedLocation, useLocation } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  counted,
  MODULE_OFF_EFFECT,
  MODULE_ON_EFFECT,
  TEAMS_UNAVAILABLE_NOTICE,
} from "../../src/copy";
import {
  MODULES,
  type ModuleId,
  moduleOn,
} from "../../src/core/module-registry";
import { type ManagerSettings, workspaceKey } from "../client";
import { ConfirmDialog, focusAfterDialog, Notice, toast } from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import { ModuleToggle } from "./controls";

type Change = { id: ModuleId; on: boolean };
// New grants remount the workspace and remove the dialog's original opener.
// Only the current visit can restore its replacement after a committed write.
const returnTo = new WeakMap<
  ParsedLocation,
  Change & { guild: string; actor: string }
>();

/** The switches always display the last confirmed state. */
export function ModulesSection({ data }: { data: ManagerSettings }) {
  const { guild, enabledModules } = useWorkspace();
  const visit = useLocation();
  const switches = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const write = useWrite(guild, data.csrf, "settings");
  const [intent, setIntent] = useState<Change>();
  const sending = useRef(false);
  const { broken, counts } = data.teamModule;
  const canSwitch = data.actor.canSwitchModules && data.access.administrator;
  const canChange = (id: ModuleId) =>
    canSwitch &&
    !data.paused &&
    !(id === "team" && broken && !moduleOn(data, id));
  const switching =
    intent && canChange(intent.id) && intent.on !== moduleOn(data, intent.id)
      ? MODULES.find((item) => item.id === intent.id)
      : undefined;
  // If another administrator changed it, a lingering confirmation must never
  // turn into consent for the opposite transition.
  useEffect(() => {
    if (intent && !switching) setIntent(undefined);
  }, [intent, switching]);
  useLayoutEffect(() => {
    const saved = returnTo.get(visit);
    if (!saved || enabledModules.includes(saved.id) !== saved.on) return;
    returnTo.delete(visit);
    if (
      saved.actor !== data.actor.id ||
      saved.guild !== guild ||
      moduleOn(data, saved.id) !== saved.on ||
      document.activeElement !== document.body
    )
      return;
    return focusAfterDialog(
      () =>
        switches.current?.querySelector<HTMLInputElement>(
          `input[name="${saved.id}"]:enabled`,
        ) ?? null,
    );
  }, [visit, data, guild, enabledModules]);
  const change = () => {
    if (!intent || !switching || sending.current) return;
    sending.current = true;
    const { on } = intent;
    write.mutate(
      { action: "module-state", module: switching.id, on },
      {
        onSuccess: () => {
          returnTo.set(visit, { ...intent, guild, actor: data.actor.id });
          setIntent(undefined);
          toast(`${switching.name} turned ${on ? "on" : "off"}.`);
        },
        onError: () =>
          void client.invalidateQueries({ queryKey: workspaceKey(guild) }),
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };
  return (
    <>
      {broken && canSwitch && (
        <Notice tone="error">{TEAMS_UNAVAILABLE_NOTICE}</Notice>
      )}
      <div
        ref={switches}
        className="setting-list settings-switches"
        data-tour="settings-modules"
        data-tour-control=".module-toggle:has(:enabled)"
      >
        {MODULES.map(({ id }) => (
          <ModuleToggle
            key={id}
            id={id}
            on={moduleOn(data, id)}
            disabled={
              !canChange(id) || (write.isPending && switching?.id !== id)
            }
            pending={write.isPending && switching?.id === id}
            onChange={(on) => {
              returnTo.delete(visit);
              write.reset();
              setIntent({ id, on });
            }}
          />
        ))}
      </div>
      {switching && intent && (
        <ConfirmDialog
          title={`Turn ${intent.on ? "on" : "off"} ${switching.name}?`}
          tone={intent.on ? undefined : "danger"}
          confirm={intent.on ? "Turn on" : "Turn off"}
          busy={write.isPending}
          error={write.error}
          onClose={() => setIntent(undefined)}
          onConfirm={change}
        >
          <p>
            {intent.on
              ? MODULE_ON_EFFECT[switching.id]
              : MODULE_OFF_EFFECT[switching.id]}
          </p>
          {intent.on && switching.id === "team" && counts.posts > 0 && (
            <>
              <p>
                {counted(counts.posts, "post")} in{" "}
                {counted(counts.channels, "channel")}
              </p>
              {counts.now > 0 && (
                <p>
                  {counts.now === 1
                    ? "1 post goes out now"
                    : `${counts.now} posts go out now`}
                </p>
              )}
            </>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
