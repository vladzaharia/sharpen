import { HONE_PRIVACY } from "../../../src/copy";
import { Frame } from "./learn/frame";
import { PrivacyText } from "./privacy-text";

const HEAD = { id: "hone.privacy", title: HONE_PRIVACY };

/** The addendum as a page of Hone+. */
export const PrivacyPage = ({
  onBack,
  ...text
}: {
  guild: string;
  staff: boolean;
  /** The one the page already holds. Without it nothing is marked. */
  csrf?: string;
  onBack: () => void;
}) => (
  <Frame
    head={HEAD}
    busy={false}
    onBack={onBack}
    below={<PrivacyText {...text} />}
  >
    {null}
  </Frame>
);
