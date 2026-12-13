import { ArrowDown, Reply } from "lucide-react";
import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./buttons.js";
import { InFlight } from "./feedback.js";
import { Attachments, type ChatAttachment } from "./message-sources.js";

type ChatMessage = {
  kind?: "message";
  author: string;
  when?: ReactNode;
  own?: boolean;
  replyTo?: string;
  attachments?: readonly ChatAttachment[];
  onReply?: () => void;
  actions?: ReactNode;
  children?: ReactNode;
};

export function Message(
  props:
    | ChatMessage
    | { kind: "separator"; children: string }
    | { kind: "event"; children: string },
) {
  if (props.kind === "separator")
    return (
      <div className="ui-chat-break">
        <hr aria-label={props.children} />
        <span aria-hidden>{props.children}</span>
      </div>
    );
  if (props.kind === "event")
    return <p className="ui-chat-event">{props.children}</p>;
  const {
    author,
    when,
    own,
    replyTo,
    children,
    attachments,
    onReply,
    actions,
  } = props;
  return (
    <article
      aria-label={author}
      className="ui-chat-message"
      data-own={own || undefined}
    >
      <header>
        <strong>{author}</strong>
        {when != null && <span>{when}</span>}
      </header>
      {replyTo && <blockquote>{replyTo}</blockquote>}
      {children != null && <div className="ui-chat-body">{children}</div>}
      {attachments && <Attachments items={attachments} />}
      {(onReply || actions) && (
        <div className="actions">
          {onReply && (
            <Button
              variant="quiet"
              aria-label={`Reply to ${author}`}
              onClick={onReply}
            >
              <Reply size={16} aria-hidden /> Reply
            </Button>
          )}
          {actions}
        </div>
      )}
    </article>
  );
}

// Keep the reader's place while they are reviewing older messages. Growth
// can come from a new message, streamed text, or a later image layout.
export function Transcript({
  label,
  typing,
  children,
}: {
  label: string;
  typing?: string;
  children: ReactNode;
}) {
  const id = useId();
  const log = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const offset = useRef(0);
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    const frame = log.current;
    const content = thread.current;
    if (!frame || !content) return;
    function follow() {
      if (!frame) return;
      const reading =
        frame.contains(frame.ownerDocument.activeElement) &&
        frame !== frame.ownerDocument.activeElement;
      if (following.current && !reading && frame.scrollTop >= offset.current)
        frame.scrollTop = frame.scrollHeight;
      offset.current = frame.scrollTop;
      const bottom =
        frame.scrollHeight - frame.clientHeight - frame.scrollTop < 2;
      following.current = bottom;
      setAway(!bottom);
    }
    const observer = new ResizeObserver(follow);
    observer.observe(frame);
    observer.observe(content);
    follow();
    return () => observer.disconnect();
  }, []);
  return (
    <div className="ui-transcript">
      <div
        ref={log}
        id={id}
        role="log"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users scroll the labelled history independently of the page.
        tabIndex={0}
        aria-label={label}
        aria-live="polite"
        aria-relevant="additions"
        aria-atomic="false"
        onScroll={(event) => {
          const frame = event.currentTarget;
          // A programmatic scroll event can arrive after another append.
          // Only a changed reader position can pause automatic following.
          if (frame.scrollTop === offset.current) return;
          offset.current = frame.scrollTop;
          following.current =
            frame.scrollHeight - frame.clientHeight - frame.scrollTop < 2;
          setAway(!following.current);
        }}
      >
        <div ref={thread}>{children}</div>
      </div>
      {away && (
        <Button
          aria-controls={id}
          variant="quiet"
          onClick={() => {
            if (!log.current) return;
            following.current = true;
            log.current.focus({ preventScroll: true });
            log.current.scrollTop = log.current.scrollHeight;
            offset.current = log.current.scrollTop;
            setAway(false);
          }}
        >
          <ArrowDown size={16} aria-hidden /> Latest messages
        </Button>
      )}
      {typing !== undefined && (
        <div className="ui-chat-writing">
          {typing && <InFlight>{typing}</InFlight>}
        </div>
      )}
    </div>
  );
}
