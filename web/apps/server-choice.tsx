import { Check, ChevronsUpDown } from "lucide-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import type { AppServer } from "../../src/apps";
import { Crest } from "../brand";
import { ChoiceDialog } from "./choice-dialog";

type Server = Pick<AppServer, "guildId" | "name" | "icon" | "identity">;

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
          anchor={chooser?.anchor ?? button}
          end={!chooser}
          onClose={close}
        >
          <ul className="server-choices">
            {servers.map((server) => {
              const active = server.guildId === activeServer?.guildId;
              const identity = server.identity;
              return (
                <li key={server.guildId}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      close();
                      if (!active) onChange(server.guildId);
                    }}
                  >
                    <Crest
                      team={{ name: server.name, logoUrl: server.icon }}
                      size={32}
                      decorative
                    />
                    <span>
                      <strong>{server.name}</strong>
                      {identity && (
                        <small>
                          {identity.name}
                          {identity.number && ` #${identity.number}`}
                        </small>
                      )}
                    </span>
                    {active && <Check size={18} aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
        </ChoiceDialog>
      )}
    </>
  );
}
