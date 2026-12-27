import { Check, ChevronRight, ChevronsUpDown } from "lucide-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import type { AppServer } from "../../src/apps";
import { ChoiceDialog } from "../apps/choice-dialog";
import { Crest } from "../brand";

export type Server = Pick<
  AppServer,
  "guildId" | "name" | "icon" | "identity" | "teams"
>;

export function ServerLabel({
  server,
}: {
  server: Pick<Server, "name" | "icon">;
}) {
  return (
    <span className="server-current" title={server.name}>
      <Crest
        team={{ name: server.name, logoUrl: server.icon }}
        size={22}
        decorative
      />
      <span>{server.name}</span>
    </span>
  );
}

export function ServerChoice({
  servers,
  selected,
  label,
  teamName,
  onChange,
  chooser,
}: {
  servers: readonly Server[];
  selected?: Server;
  label?: ReactNode;
  teamName?: string;
  onChange: (id: string) => void;
  chooser?: {
    anchor: RefObject<HTMLElement | null>;
    open: boolean;
    show: () => void;
    close: () => void;
  };
}) {
  const [visible, setVisible] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const open = chooser?.open ?? visible;
  const close = chooser?.close ?? (() => setVisible(false));
  if (!servers.length) return null;
  const activeServer = servers.find(
    ({ guildId }) => guildId === selected?.guildId,
  );
  const trigger = activeServer
    ? (label ?? <ServerLabel server={activeServer} />)
    : "Choose a server";
  if (activeServer && servers.length === 1) return trigger;
  return (
    <>
      <button
        ref={button}
        className="server-switch"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          if (chooser) chooser.show();
          else setVisible(true);
        }}
      >
        {activeServer && (
          <span className="sr-only">
            Switch server,
            {teamName &&
              teamName !== activeServer.name &&
              ` ${activeServer.name},`}
          </span>
        )}
        {trigger}
        <ChevronsUpDown size={16} aria-hidden />
      </button>
      {open && (
        <ChoiceDialog
          title="Switch server"
          paint="snow"
          anchor={chooser?.anchor ?? button}
          end={!chooser}
          hung={!chooser}
          onClose={close}
        >
          <ServerChoices
            servers={servers}
            current={activeServer?.guildId}
            onSelect={(id) => {
              close();
              if (id !== activeServer?.guildId) onChange(id);
            }}
          />
        </ChoiceDialog>
      )}
    </>
  );
}

/** Rally drills into the teams on a server before changing workspaces. */
export function ServerChoices({
  servers,
  current,
  onSelect,
  drillDown = false,
  returnTo,
}: {
  servers: readonly Server[];
  current?: string;
  onSelect: (id: string) => void;
  drillDown?: boolean;
  returnTo?: string;
}) {
  return (
    <ul className="server-choices choice-list">
      {servers.map(({ guildId, name, icon, identity, teams }) => (
        <li key={guildId}>
          <button
            type="button"
            data-return-focus={guildId === returnTo || undefined}
            aria-pressed={guildId === current}
            onClick={() => onSelect(guildId)}
          >
            <Crest team={{ name, logoUrl: icon }} size={32} decorative />
            <span>
              <strong>{name}</strong>
              {teams?.length ? (
                <small>{teams.map((team) => team.name).join(", ")}</small>
              ) : (
                identity && (
                  <small>
                    {identity.name}
                    {identity.number && ` #${identity.number}`}
                  </small>
                )
              )}
            </span>
            {drillDown ? (
              <ChevronRight size={18} aria-hidden />
            ) : (
              guildId === current && <Check size={18} aria-hidden />
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
