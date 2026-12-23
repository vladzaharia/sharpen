import { type ReactElement, type ReactNode, useEffect, useRef } from "react";
import { Place } from "../../../shell/place";
import { Styles } from "../../../shell/styles";
import { Button } from "../../../ui";
import { useWorkspace } from "../../../workspace";
import { MyAppsLink } from "../../directory";
import { BesideStyles } from "../settings-sections/beside";
import css from "./setup.css?url";

/** The buttons at the foot of a page of setup. */
export function Deck({ children }: { children: ReactNode }) {
  return <div className="office-setup__deck">{children}</div>;
}

/** A page of setup: its name, how far along it is, and what it holds. */
export function SetupPlace({
  id,
  title,
  sign,
  step,
  children,
}: {
  id: string;
  title: string;
  sign?: ReactElement;
  step?: string;
  children: ReactNode;
}) {
  return (
    <>
      <Styles href={css} />
      <BesideStyles />
      <Place
        id={`setup-${id}`}
        title={title}
        paint="snow"
        low
        sign={sign}
        fact={step}
      >
        <div className="office-setup">{children}</div>
      </Place>
    </>
  );
}

/** Nothing can be done here: the fact, the way out and, where it may help, another try. */
export function Halt({
  title,
  retry,
  busy,
}: {
  title: string;
  retry?: () => void;
  busy?: boolean;
}) {
  const { guild } = useWorkspace();
  return (
    <SetupPlace id="halt" title={title}>
      <Deck>
        <MyAppsLink guild={guild} />
        <span />
        {retry && (
          <Button variant="primary" disabled={busy} onClick={retry}>
            Try again
          </Button>
        )}
      </Deck>
    </SetupPlace>
  );
}

/** Focus goes to the button that answers what was just saved. */
export function useFocusWhen(target: string | null) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target) return;
    root.current
      ?.querySelector<HTMLElement>(`[data-focus="${target}"]`)
      ?.focus();
  }, [target]);
  return root;
}
