import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { IconButton } from "../../../../packages/ui/src";
import { PageBack } from "../../../shell/back";

export function Heading({
  title,
  back,
  busy,
  children,
}: {
  title: string;
  back: () => void;
  busy: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="hp-heading">
      <PageBack onBack={back} disabled={busy}>
        <IconButton label="Back" variant="quiet" disabled={busy} onClick={back}>
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
      </PageBack>
      <h1>{title}</h1>
      {children}
    </header>
  );
}
