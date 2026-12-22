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
type Register = (step: Step, outer: boolean) => () => void;

export const PageBacks = createContext<Register | null>(null);

/** For the shell: the step that wins, and how a page hands its own over. */
export function usePageBacks() {
  const [steps, setSteps] = useState<Step[]>([]);
  const register = useCallback<Register>((step, outer) => {
    setSteps((all) => (outer ? [step, ...all] : [...all, step]));
    return () => setSteps((all) => all.filter((other) => other !== step));
  }, []);
  return { step: steps.at(-1), register };
}

/**
 * Where the header's Back goes while this is on the page. Draws nothing under the header;
 * without one it draws its children. `outer` gives way to a page inside it.
 */
export function PageBack({
  onBack,
  disabled,
  outer = false,
  children = null,
}: {
  onBack: Step;
  disabled?: boolean;
  outer?: boolean;
  children?: ReactNode;
}) {
  const register = useContext(PageBacks);
  const latest = useRef({ onBack, disabled });
  useLayoutEffect(() => {
    latest.current = { onBack, disabled };
  });
  useLayoutEffect(
    () =>
      register?.(() => {
        if (!latest.current.disabled) latest.current.onBack();
      }, outer),
    [register, outer],
  );
  return register ? null : children;
}
