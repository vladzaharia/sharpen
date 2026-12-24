import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/* One Back on a page, the header's. A page with its own step back hands it over. */

type Step = () => void;
type Held = { press: Step; disabled: boolean; listed: boolean };
type Register = (
  step: Step,
  outer: boolean,
  listed: boolean,
) => { drop(): void; disable(disabled: boolean): void };

export const PageBacks = createContext<Register | null>(null);

/** For the shell: the step that wins, and how a page hands its own over. */
export function usePageBacks() {
  const [steps, setSteps] = useState<Held[]>([]);
  const register = useCallback<Register>((press, outer, listed) => {
    const held = { press, disabled: false, listed };
    setSteps((all) => (outer ? [held, ...all] : [...all, held]));
    return {
      drop: () =>
        setSteps((all) => all.filter((other) => other.press !== press)),
      // In its place: a page does not come to the front by being busy.
      disable: (disabled) =>
        setSteps((all) =>
          all.some(
            (other) => other.press === press && other.disabled !== disabled,
          )
            ? all.map((other) =>
                other.press === press ? { ...other, disabled } : other,
              )
            : all,
        ),
    };
  }, []);
  return { step: steps.at(-1), register };
}

/**
 * Where the header's Back goes while this is on the page. Draws nothing under the header;
 * without one it draws its children. `outer` gives way to a page inside it.
 * `listed` is a step to a place of the directory, which needs no arrow where that stands open.
 */
export function PageBack({
  onBack,
  disabled = false,
  outer = false,
  listed = false,
  children = null,
}: {
  onBack: Step;
  disabled?: boolean;
  outer?: boolean;
  listed?: boolean;
  children?: ReactNode;
}) {
  const register = useContext(PageBacks);
  const latest = useRef({ onBack, disabled });
  useLayoutEffect(() => {
    latest.current = { onBack, disabled };
  });
  const held = useRef<ReturnType<Register>>(undefined);
  useLayoutEffect(() => {
    held.current = register?.(
      () => {
        if (!latest.current.disabled) latest.current.onBack();
      },
      outer,
      listed,
    );
    return held.current?.drop;
  }, [register, outer, listed]);
  useLayoutEffect(() => {
    held.current?.disable(disabled);
  }, [disabled]);
  return register ? null : children;
}
