import { Check, ChevronsUpDown } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import type { AppServer } from "../../src/apps";
import { Crest } from "../brand";
import { Sheet } from "../ui";

type Server = Pick<AppServer, "guildId" | "name" | "icon" | "identity">;

function ServerLabel({ server }: { server: Server }) {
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
}: {
  servers: readonly Server[];
  selected?: Server;
  label?: ReactNode;
  teamName?: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const choices = useRef<HTMLUListElement>(null);
  const current = useRef<HTMLButtonElement>(null);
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
        className="server-switch"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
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
        <Sheet
          title="Switch server"
          onClose={() => setOpen(false)}
          initialFocus={current}
        >
          <ul className="server-choices" ref={choices}>
            {servers.map((server, i) => {
              const active = server.guildId === activeServer?.guildId;
              const identity = server.identity;
              return (
                <li key={server.guildId}>
                  <button
                    type="button"
                    aria-pressed={active}
                    ref={
                      active || (!activeServer && i === 0) ? current : undefined
                    }
                    onClick={() => {
                      setOpen(false);
                      if (!active) onChange(server.guildId);
                    }}
                    onKeyDown={(event) => {
                      const count = servers.length;
                      const index = {
                        Home: 0,
                        End: count - 1,
                        ArrowUp: (i + count - 1) % count,
                        ArrowDown: (i + 1) % count,
                      }[event.key];
                      if (index === undefined) return;
                      event.preventDefault();
                      choices.current
                        ?.querySelectorAll("button")
                        [index]?.focus();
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
        </Sheet>
      )}
    </>
  );
}
