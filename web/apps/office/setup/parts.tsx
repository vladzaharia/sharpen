import { useRouter, useSearch } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import { type ReactElement, type ReactNode, useEffect, useRef } from "react";
import { publicUrl } from "../../../../src/hosts";
import { Place } from "../../../shell/place";
import { Styles } from "../../../shell/styles";
import { Button, toast } from "../../../ui";
import { scopedSearch, useWorkspace } from "../../../workspace";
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
  handOver,
}: {
  title: string;
  retry?: () => void;
  busy?: boolean;
  /** Someone else has to finish: offer the address of setup to send them. */
  handOver?: boolean;
}) {
  const { guild } = useWorkspace();
  return (
    <SetupPlace id="halt" title={title}>
      <Deck>
        <MyAppsLink guild={guild} />
        <span />
        {handOver && <CopySetupLink />}
        {retry && (
          <Button variant="primary" disabled={busy} onClick={retry}>
            Try again
          </Button>
        )}
      </Deck>
    </SetupPlace>
  );
}

function CopySetupLink() {
  const { guild } = useWorkspace();
  const router = useRouter();
  const search = useSearch({ strict: false });
  const copy = async () => {
    const { href } = router.buildLocation({
      to: "/setup",
      search: { ...scopedSearch(search, guild), step: undefined },
    });
    try {
      // One origin for everything answers with a path, and a copied path opens nothing.
      const link = new URL(publicUrl(href, location.origin), location.origin);
      await navigator.clipboard.writeText(link.href);
      toast("Link copied");
    } catch {
      toast("Copy the address of this page.", "error");
    }
  };
  return (
    <Button variant="primary" onClick={() => void copy()}>
      <Copy aria-hidden size={18} />
      Copy link
    </Button>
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
