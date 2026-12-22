import type { ComponentProps } from "react";

type CodeProps = Omit<
  ComponentProps<"code">,
  "children" | "dangerouslySetInnerHTML"
> & {
  children: string;
};

export function InlineCode({ className = "", ...props }: CodeProps) {
  return <code {...props} className={`ui-inline-code ${className}`} />;
}
