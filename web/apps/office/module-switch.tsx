import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ParsedLocation, useLocation } from "@tanstack/react-router";
import { CircleAlert, CircleMinus, Lock, Send } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ConfirmDialog, Fault, Switch, toast } from "../../../packages/ui/src";
import {
  counted,
  EDITOR_REFUSED,
  MODULE_NAMES,
  MODULE_OFF_EFFECT,
  MODULE_ON_EFFECT,
  TEAMS_UNAVAILABLE_NOTICE,
} from "../../../src/copy";
import {
  MODULES,
  type ModuleId,
  moduleOn,
} from "../../../src/core/module-registry";
import {
  ApiError,
  type ManagerSettings,
  settingsQuery,
  workspaceKey,
} from "../../client";
import { Styles } from "../../shell/styles";
import { focusAfterDialog } from "../../ui";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import css from "./settings.css?url";

type Change = { id: ModuleId; on: boolean };
// New grants remount the workspace and remove the dialog's original opener.
// Only the current visit can restore its replacement after a committed write.
const returnTo = new WeakMap<
  ParsedLocation,
  Change & { guild: string; actor: string }
>();

/** One switch at a time: it asks, says what follows, and nothing looks switched
 * before the server has answered. */
export function useModuleSwitch(data: ManagerSettings) {
  const { guild, enabledModules } = useWorkspace();
  const visit = useLocation();
  const client = useQueryClient();
  const write = useWrite(guild, data.csrf, "settings");
  const [intent, setIntent] = useState<Change>();
  const sending = useRef(false);
  // An answer that never came may still have switched it.
  const unsure = useRef(false);
  const { broken, counts } = data.teamModule;
  const canSwitch = data.actor.canSwitchModules && data.access.administrator;
  const canChange = (id: ModuleId) =>
    canSwitch &&
    !data.paused &&
    !(id === "team" && broken && !moduleOn(data, id));
  const settled = !!intent && intent.on === moduleOn(data, intent.id);
  const switching =
    intent && !settled && canChange(intent.id)
      ? MODULES.find((item) => item.id === intent.id)
      : undefined;
  // If another administrator changed it, a lingering confirmation must never
  // turn into consent for the opposite transition.
  useEffect(() => {
    if (!intent || switching) return;
    if (settled && !sending.current) {
      const name = MODULE_NAMES[intent.id];
      const state = intent.on ? "on" : "off";
      toast(
        unsure.current
          ? `${name} turned ${state}`
          : `Somebody else turned ${name} ${state}`,
        "neutral",
      );
    }
    setIntent(undefined);
  }, [intent, switching, settled]);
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
    return focusAfterDialog(() =>
      document.querySelector<HTMLInputElement>(
        `main input[role="switch"][name="${saved.id}"]:enabled`,
      ),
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
          toast(`${switching.name} turned ${on ? "on" : "off"}`);
        },
        onError: (error) => {
          unsure.current = !(error instanceof ApiError) || error.status >= 500;
          // The refusal stays in the question. A lost session would take the page away.
          if (!(error instanceof ApiError && error.status === 401))
            void client.invalidateQueries({ queryKey: workspaceKey(guild) });
        },
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };
  const effect =
    switching && intent
      ? (intent.on ? MODULE_ON_EFFECT : MODULE_OFF_EFFECT)[switching.id]
      : "";
  const [first = "", ...rest] = effect.split(/(?<=\.)\s+/);
  return {
    broken: broken && canSwitch,
    canSwitch,
    canChange,
    pending: (id: ModuleId) => write.isPending && switching?.id === id,
    disabled: (id: ModuleId) =>
      !canChange(id) || (write.isPending && switching?.id !== id),
    ask: (id: ModuleId, on: boolean) => {
      returnTo.delete(visit);
      unsure.current = false;
      write.reset();
      setIntent({ id, on });
    },
    dialog: switching && intent && (
      <ConfirmDialog
        title={`Turn ${intent.on ? "on" : "off"} ${switching.name}?`}
        confirm={intent.on ? "Turn on" : "Turn off"}
        cancel={intent.on ? "Leave it off" : "Keep it on"}
        busy={write.isPending}
        error={write.error}
        onClose={() => setIntent(undefined)}
        onConfirm={change}
      >
        <ul className="office-settings__effect">
          <li>
            {intent.on ? <Send aria-hidden /> : <CircleMinus aria-hidden />}
            <span>
              <strong>{first}</strong> {rest.join(" ")}
            </span>
          </li>
          {intent.on && switching.id === "team" && counts.posts > 0 && (
            <li className="office-settings__effect-count">
              <span>
                {counted(counts.posts, "post")} in{" "}
                {counted(counts.channels, "channel")}
              </span>
              {counts.now > 0 && (
                <strong>
                  {counts.now === 1
                    ? "1 post goes out now"
                    : `${counts.now} posts go out now`}
                </strong>
              )}
            </li>
          )}
        </ul>
      </ConfirmDialog>
    ),
  };
}

export type ModuleSwitches = ReturnType<typeof useModuleSwitch>;

/** The switch of one module; its last confirmed state in words for whoever may not use it. */
export function ModuleSwitch({
  data,
  id,
  modules,
  named = false,
}: {
  data: ManagerSettings;
  id: ModuleId;
  modules: ModuleSwitches;
  /** The name stands in the row; otherwise the heading beside it says it. */
  named?: boolean;
}) {
  const on = moduleOn(data, id);
  if (!named && !modules.canSwitch)
    return (
      <span className="office-settings__locked">
        <Lock aria-hidden />
        {on ? "On" : "Off"}
      </span>
    );
  return (
    <Switch
      name={id}
      label={MODULE_NAMES[id]}
      hideLabel={!named}
      checked={on}
      disabled={modules.disabled(id)}
      pending={modules.pending(id)}
      onCheckedChange={(next) => modules.ask(id, next)}
    />
  );
}

export function TeamsUnavailable() {
  return (
    <ul className="office-settings__notices">
      <Fault
        tone="error"
        sign={<CircleAlert />}
        name={TEAMS_UNAVAILABLE_NOTICE.replace(/\.$/, "")}
      />
    </ul>
  );
}

/** The three switches on their own: This week shows them while every module is off. */
export function ModulesSection({ data }: { data: ManagerSettings }) {
  const modules = useModuleSwitch(data);
  return (
    <>
      <Styles href={css} />
      {modules.broken && <TeamsUnavailable />}
      <ul className="office-settings__switches" data-tour="settings-modules">
        {MODULES.map(({ id }) => (
          <li key={id}>
            <ModuleSwitch data={data} id={id} modules={modules} named />
          </li>
        ))}
      </ul>
      {modules.dialog}
    </>
  );
}

/** The one switch a page of a module that is off stands under. */
export function ModuleOffSwitch({ id }: { id: ModuleId }) {
  const { guild, enabledModules } = useWorkspace();
  const { data } = useQuery({
    ...settingsQuery(guild),
    enabled: !enabledModules.includes(id),
  });
  return data?.scope === "manager" && !moduleOn(data, id) ? (
    <OneSwitch data={data as ManagerSettings} id={id} />
  ) : null;
}

function OneSwitch({ data, id }: { data: ManagerSettings; id: ModuleId }) {
  const modules = useModuleSwitch(data);
  return (
    <>
      <Styles href={css} />
      <ul className="office-settings__switches" data-tour="settings-modules">
        <li>
          <ModuleSwitch data={data} id={id} modules={modules} named />
        </li>
      </ul>
      {!data.access.administrator && (
        <p className="office-settings__locked">
          <Lock aria-hidden />
          {EDITOR_REFUSED.admin.replace(/\.$/, "")}
        </p>
      )}
      {modules.dialog}
    </>
  );
}
