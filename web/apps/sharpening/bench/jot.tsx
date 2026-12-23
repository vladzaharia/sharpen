import { MessageSquare } from "lucide-react";

/** What somebody wrote about a pair. */
export const Jot = ({ children }: { children: string }) => (
  <p className="grind-pair__jot">
    <MessageSquare aria-hidden />
    <span>{children}</span>
  </p>
);
