import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Button, buttonClass } from "../packages/ui/src/buttons";
import { embedded } from "./client";
import { signInUrl } from "./workspace";

/** Sign in in a new tab, so that the open layer and what was typed stay. Coming back reads
 * afresh, CSRF token and all, and the refusal goes. */
export function SignInWay({ onBack }: { onBack: () => void }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (embedded) return;
    const back = () => void queryClient.invalidateQueries().then(onBack);
    window.addEventListener("focus", back, { once: true });
    return () => window.removeEventListener("focus", back);
  }, [queryClient, onBack]);
  if (embedded)
    return <Button onClick={() => location.reload()}>Reload</Button>;
  return (
    <a
      className={buttonClass({ variant: "primary" })}
      href={signInUrl(location.pathname + location.search)}
      target="_blank"
      rel="noreferrer"
    >
      Sign in
    </a>
  );
}
