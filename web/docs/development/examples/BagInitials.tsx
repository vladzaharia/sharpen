import {
  ActionLink,
  DownloadLink,
  Form,
  SignaturePad,
  type SignatureValue,
} from "@sharpen/ui";
import { Download } from "lucide-react";
import { useState } from "react";

export default function BagInitials() {
  const [mark, update] = useState<SignatureValue | null>(null);
  return (
    <Form onSubmit={(event) => event.preventDefault()}>
      <SignaturePad
        label="Initials"
        name="mark"
        onValueChange={update}
        actions={
          mark?.kind === "drawing" ? (
            <ActionLink
              variant="secondary"
              href={mark.png}
              download="initials.png"
            >
              <Download size={17} aria-hidden /> Download
            </ActionLink>
          ) : (
            mark && <DownloadLink filename="initials.txt" text={mark.text} />
          )
        }
      />
    </Form>
  );
}
