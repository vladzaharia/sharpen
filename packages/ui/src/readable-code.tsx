import type { ComponentProps, ReactNode } from "react";

type CodeProps = Omit<
  ComponentProps<"code">,
  "children" | "dangerouslySetInnerHTML"
> & {
  children: string;
};

export function InlineCode({ className = "", ...props }: CodeProps) {
  return <code {...props} className={`ui-inline-code ${className}`} />;
}

/** Keep controls and the caption out of the copyable range. */
export function CodeBlock({
  caption,
  actions,
  ...props
}: CodeProps & {
  caption?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <figure className="ui-code-block">
      {(caption != null || actions != null) && (
        <figcaption>
          <span>{caption}</span>
          {actions}
        </figcaption>
      )}
      <pre>
        <code {...props} />
      </pre>
    </figure>
  );
}
