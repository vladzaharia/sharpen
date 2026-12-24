import { Hash, Send } from "lucide-react";
import { useRef, useState } from "react";
import {
  Button,
  Field,
  Form,
  InFlight,
  Notice,
  Options,
  toast,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { UNKNOWN_CHANNEL } from "../../../../src/copy";
import type { PageData } from "../../../settings/data";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { StatusBadge } from "../../../ui";
import { useWrite } from "../../../use-write";
import { useWorkspace } from "../../../workspace";
import css from "./extra.css?url";

/** The channel a service panel is posted to, and the panels already posted. */
export function ServicePanel({ data }: { data: PageData }) {
  const { guild } = useWorkspace();
  const panel = useWrite(guild, data.csrf);
  const [target, setTarget] = useState<string>();
  const sending = useRef(false);
  const close = () => setTarget(undefined);
  const visible =
    data.scope === "manager" && data.access.manager && data.access.sharpener;
  const channels = data.channels.map((channel) => ({
    ...channel,
    name: `#${channel.name}`,
  }));
  const selected = channels.find((item) => item.id === target);
  const busy = panel.isPending;
  if (!visible && !data.panels.length) return null;
  return (
    <section className="office-extra__panels">
      <Styles href={css} />
      <header>
        <h2>Service panel</h2>
        {visible && (
          <Button
            disabled={data.paused || !channels.length}
            onClick={() => {
              panel.reset();
              setTarget(data.panelChannelId ?? "");
            }}
          >
            Post service panel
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
      {visible && target !== undefined && !data.paused && (
        <Task
          links
          title="Post service panel"
          onClose={close}
          busy={busy}
          footer={
            <Button
              type="submit"
              form="panel-form"
              variant="primary"
              disabled={busy || !selected}
            >
              <Send aria-hidden />
              Post and pin
            </Button>
          }
        >
          <Form
            id="panel-form"
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!selected || sending.current) return;
              sending.current = true;
              try {
                await panel.mutateAsync({
                  action: "panel",
                  channelId: selected.id,
                });
                close();
                toast("Posting service panel.");
              } catch {
              } finally {
                sending.current = false;
              }
            }}
          >
            <Field label="Channel">
              <Options
                options={channels}
                name="channelId"
                empty="Choose channel"
                value={selected?.id ?? ""}
                onChange={(event) => {
                  panel.reset();
                  setTarget(event.target.value);
                }}
                disabled={busy}
                required
              />
            </Field>
            {panel.error && <Notice tone="error">{panel.error.message}</Notice>}
          </Form>
        </Task>
      )}
    </section>
  );
}
