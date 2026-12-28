import { PageBack } from "../../shell/back";
import { Pending } from "../../ui";

/** A page of this place while it is read, with its way back from the start. */
export const HoneWaiting = ({ back }: { back?: () => void }) => (
  <>
    {back && <PageBack onBack={back} />}
    <Pending page />
  </>
);
