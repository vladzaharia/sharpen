import {
  type ComponentPropsWithRef,
  cloneElement,
  Fragment,
  type HTMLAttributes,
  type JSX,
  type ReactElement,
  type Ref,
  type RefAttributes,
  useMemo,
} from "react";

export function VisuallyHidden({
  className = "",
  ...props
}: ComponentPropsWithRef<"span">) {
  return (
    <span {...props} className={`sr-only ui-visually-hidden ${className}`} />
  );
}

function combineRefs<T>(first?: Ref<T>, second?: Ref<T>): Ref<T> | undefined {
  if (!first || first === second) return second;
  if (!second) return first;
  return (node) => {
    const cleanups = [first, second].map((ref) => {
      if (typeof ref === "function") {
        const cleanup = ref(node);
        return typeof cleanup === "function" ? cleanup : () => ref(null);
      }
      ref.current = node;
      return () => {
        ref.current = null;
      };
    });
    if (node)
      return () => {
        for (const cleanup of cleanups) cleanup();
      };
  };
}

type Props = Record<string, unknown>;
function combine(base: Props, own: Props) {
  const result = { ...base, ...own };
  for (const [key, other] of Object.entries(own)) {
    const first = base[key];
    if (first == null) continue;
    if (other === undefined) {
      result[key] = first;
      continue;
    }
    if (other === null) continue;
    if (key === "className") result[key] = `${first} ${other}`.trim();
    else if (key === "style") result[key] = Object.assign({}, first, other);
    else if (
      key === "aria-describedby" ||
      key === "aria-labelledby" ||
      key === "aria-controls" ||
      key === "aria-owns"
    ) {
      const ids = `${first} ${other}`.trim().split(/\s+/);
      result[key] = Array.from(new Set(ids)).join(" ");
    } else if (
      /^on[A-Z]/.test(key) &&
      typeof first === "function" &&
      typeof other === "function" &&
      first !== other
    ) {
      result[key] = (...args: unknown[]) => {
        other(...args);
        const event = args[0];
        if (
          !(
            event &&
            typeof event === "object" &&
            "defaultPrevented" in event &&
            event.defaultPrevented
          )
        )
          first(...args);
      };
    }
  }
  return result;
}

type Attributes<Tag extends keyof JSX.IntrinsicElements> = Partial<
  ComponentPropsWithRef<Tag>
>;

/** The consumer runs first. A cancelled DOM event must not also run the
 * default action. The outer and inner descriptions both remain available. */
export function mergeProps<Tag extends keyof JSX.IntrinsicElements = "div">(
  defaults: Attributes<Tag>,
  own: Attributes<Tag>,
): Attributes<Tag> {
  const props = combine(defaults, own);
  const ref = combineRefs(
    defaults.ref as Ref<Element>,
    own.ref as Ref<Element>,
  );
  return { ...props, ...(ref ? { ref } : {}) } as Attributes<Tag>;
}

type Target = HTMLAttributes<HTMLElement> & RefAttributes<HTMLElement>;
export function Slot({
  children,
  ref,
  ...props
}: Target & { children: ReactElement<Target> }) {
  const childRef = children.props.ref;
  const merged = useMemo(() => combineRefs(ref, childRef), [ref, childRef]);
  if (children.type === Fragment)
    throw new TypeError("Use one element that forwards its props.");
  return cloneElement(children, {
    ...combine(props, { ...children.props }),
    ...(merged ? { ref: merged } : {}),
  });
}
