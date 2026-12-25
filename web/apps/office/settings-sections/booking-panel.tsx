import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight, Hash, Send } from "lucide-react";
import { useRef, useState } from "react";
import { Button, InFlight, Notice, toast } from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { BOOKING_PANEL, UNKNOWN_CHANNEL } from "../../../../src/copy";
import type { PageData } from "../../../settings/data";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { StatusBadge } from "../../../ui";
import { useWrite } from "../../../use-write";
import { scopedSearch, useWorkspace } from "../../../workspace";
import css from "./extra.css?url";

/** The channel a booking panel is posted to, and the panels already posted. */
export function BookingPanel({ data }: { data: PageData }) {
  const { guild } = useWorkspace();
  const panel = useWrite(guild, data.csrf);
  const search = useSearch({ strict: false });
  const [open, setOpen] = useState(false);
  const sending = useRef(false);
  const close = () => setOpen(false);
  const visible =
    data.scope === "manager" && data.access.manager && data.access.sharpener;
  const channels = data.channels.map((channel) => ({
    ...channel,
    name: `#${channel.name}`,
  }));
  // Chosen on Channels, where it follows the session posts until set.
  const saved = data.scope === "manager" ? data.panelChannelId : null;
  const selected = channels.find((item) => item.id === saved);
  const busy = panel.isPending;
  if (!visible && !data.panels.length) return null;
  return (
    <section className="office-extra__panels">
      <Styles href={css} />
      <header>
        <h2>{BOOKING_PANEL}</h2>
        {visible && (
          <Button
            disabled={data.paused || !channels.length}
            onClick={() => {
              panel.reset();
              setOpen(true);
            }}
          >
            Post booking panel
          </Button>
        )}
      </header>
      {data.panels.length > 0 && (
        <ul className="office-extra__rows">
          {data.panels.map((post) => {
            const name = channels.find((c) => c.id === post.channel_id)?.name;
            return (
              <li key={post.id}>
                <Hash aria-hidden />
                <span className="office-extra__rows-words">
                  <strong>{name?.slice(1) ?? UNKNOWN_CHANNEL}</strong>
                  {post.last_error && <small>{post.last_error}</small>}
                </span>
                {post.last_error ? (
                  <StatusBadge status="post-failed" />
                ) : !post.message_id ? (
                  <InFlight>Posting</InFlight>
                ) : post.pin === -1 ? (
                  <StatusBadge status="pin-failed" />
                ) : null}
                {post.message_id && (
                  <a
                    className={buttonClass({})}
                    href={`https://discord.com/channels/${guild}/${post.channel_id}/${post.message_id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open in Discord
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {visible && open && !data.paused && (
        <Task
          links
          title="Post booking panel"
          onClose={close}
          busy={busy}
          footer={
            <Button
              variant="primary"
              disabled={busy || !selected}
              onClick={async () => {
                if (!selected || sending.current) return;
                sending.current = true;
                try {
                  await panel.mutateAsync({
                    action: "panel",
                    channelId: selected.id,
                  });
                  close();
                  toast("Posting booking panel.");
                } catch {
                } finally {
                  sending.current = false;
                }
              }}
            >
              <Send aria-hidden />
              Post and pin
            </Button>
          }
        >
          <div className="office-extra__links">
            <Link
              to="/settings/$section"
              params={{ section: "channels" }}
              search={scopedSearch(search, guild, {})}
            >
              <Hash aria-hidden />
              <strong>Channel</strong>
              <span>
                {selected?.name ??
                  (saved ? UNKNOWN_CHANNEL : "Choose channel")}
              </span>
              <ChevronRight aria-hidden />
            </Link>
          </div>
          {panel.error && <Notice tone="error">{panel.error.message}</Notice>}
        </Task>
      )}
    </section>
  );
}
