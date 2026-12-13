import { Message, MessageComposer, Transcript } from "@sharpen/ui";
import { useRef, useState } from "react";

const question = "Who has tape?";
type Post = { id: number; text: string; quote?: string };

export default function BenchChat() {
  const input = useRef<HTMLTextAreaElement>(null);
  const [posts, change] = useState<Post[]>([]);
  const [draft, edit] = useState("");
  const [reply, quote] = useState(false);

  return (
    <div className="stack">
      <Transcript
        label="Equipment room"
        typing={draft.trim() ? "Jay is typing…" : ""}
      >
        <Message kind="separator">Today</Message>
        <Message kind="event">Jay joined.</Message>
        <Message
          author="Ana"
          when="4 pm"
          onReply={() => {
            quote(true);
            input.current?.focus();
          }}
        >
          {question}
        </Message>
        {posts.map((post) => (
          <Message key={post.id} author="Jay" own replyTo={post.quote}>
            {post.text}
          </Message>
        ))}
      </Transcript>
      <MessageComposer
        label="Message to the crew"
        value={draft}
        onValueChange={edit}
        ref={input}
        suggestions={["I do.", "At the desk."]}
        reply={
          reply ? { quote: question, onCancel: () => quote(false) } : undefined
        }
        onSend={(text) => {
          change([
            ...posts,
            { id: posts.length + 1, text, quote: reply ? question : undefined },
          ]);
          edit("");
          quote(false);
        }}
      />
    </div>
  );
}
