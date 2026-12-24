import {
  AppNav,
  Button,
  Frame,
  FrameHeader,
  FramePage,
  PageHeading,
} from "@sharpen/ui";
import { useState } from "react";

export default function TeamFrame({ onExit }: { onExit: () => void }) {
  const [page, setPage] = useState("Lineup");

  return (
    <Frame
      label="Ice Owls"
      header={
        <FrameHeader>
          <strong>Ice Owls</strong>
          <AppNav label="Game day">
            {["Lineup", "Duties"].map((name) => (
              <button
                type="button"
                key={name}
                aria-current={name === page ? "page" : undefined}
                onClick={() => setPage(name)}
              >
                {name}
              </button>
            ))}
          </AppNav>
          <Button onClick={onExit}>Back to guide</Button>
        </FrameHeader>
      }
    >
      <FramePage>
        <div className="app-content">
          <PageHeading title={page} />
          <p>
            {page === "Lineup"
              ? "Germaine at center"
              : "Hollander brings pucks"}
          </p>
        </div>
      </FramePage>
    </Frame>
  );
}
