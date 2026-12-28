import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/** A layer whose save cannot work until something else is done holds its main button. */
const Held = createContext({ held: false, hold: () => () => {} });

export function HeldScope({ children }: { children: ReactNode }) {
  const [holds, setHolds] = useState(0);
  const hold = useCallback(() => {
    setHolds((n) => n + 1);
    return () => setHolds((n) => n - 1);
  }, []);
  const value = useMemo(() => ({ held: holds > 0, hold }), [holds, hold]);
  return <Held value={value}>{children}</Held>;
}

export const useHeld = () => useContext(Held).held;

export function useHold(on: boolean) {
  const holding = useRef(useContext(Held).hold);
  useLayoutEffect(() => (on ? holding.current() : undefined), [on]);
}
