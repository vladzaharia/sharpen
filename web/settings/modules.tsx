import { useState } from "react";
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
import { useChangeMotion } from "../brand";
import type { ManagerSettings } from "../client";
import { Button, ConfirmDialog, Notice, Panel, toast } from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";

/** The switches as a page's panel; a broken Teams module is announced above the panel, not boxed inside it. */
export function ModulesSection({ data }: { data: ManagerSettings }) {
  return (
    <>
      {data.teamModule.broken && data.actor.canSwitchModules && (
        <Notice tone="error">{TEAMS_UNAVAILABLE_NOTICE}</Notice>
      )}
      <Panel>
        <ModuleSwitches data={data} />
      </Panel>
    </>
  );
}

function ModuleLabel({ name, on }: { name: string; on: boolean }) {
  const ref = useChangeMotion<HTMLElement>(Number(on), "receipt");
  return <strong ref={ref}>{name}</strong>;
}

/** The module switches, in registry order: Turn on and Turn off, for server administrators (settings design 2.1). */
export function ModuleSwitches({ data }: { data: ManagerSettings }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "settings");
  const [open, setOpen] = useState<ModuleId | null>(null);
  const status = data.teamModule;
  const canSwitch = data.actor.canSwitchModules;
  const { counts } = status;
  const switching = MODULES.find((module) => module.id === open);
  const on = switching ? moduleOn(data, switching.id) : false;
  const change = () => {
    if (!switching) return;
    write.mutate(
      { action: "module-state", module: switching.id, on: !on },
      {
        onSuccess: () => {
          setOpen(null);
          toast(`${switching.name} turned ${on ? "off" : "on"}.`);
        },
      },
    );
  };
  return (
    <>
      <div className="record-list settings-switches">
        {MODULES.map((module) => {
          const moduleIsOn = moduleOn(data, module.id);
          const broken = module.id === "team" && status.broken;
          return (
            <div className="record" key={module.id}>
              <div className="record-label">
                <ModuleLabel name={module.name} on={moduleIsOn} />
              </div>
              <Button
                variant={moduleIsOn ? "secondary" : "primary"}
                aria-label={`Turn ${moduleIsOn ? "off" : "on"} ${module.name}`}
                disabled={
                  !canSwitch || (broken && !moduleIsOn) || write.isPending
                }
                onClick={() => {
                  write.reset();
                  setOpen(module.id);
                }}
              >
                {moduleIsOn ? "Turn off" : "Turn on"}
              </Button>
            </div>
          );
        })}
      </div>
      {switching && (
        <ConfirmDialog
          title={`Turn ${on ? "off" : "on"} ${switching.name}?`}
          tone={on ? "danger" : undefined}
          confirm={on ? "Turn off" : "Turn on"}
          busy={write.isPending}
          error={write.error}
          onClose={() => setOpen(null)}
          onConfirm={change}
        >
          <p>
            {on
              ? MODULE_OFF_EFFECT[switching.id]
              : MODULE_ON_EFFECT[switching.id]}
          </p>
          {!on && switching.id === "team" && counts.posts > 0 && (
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
