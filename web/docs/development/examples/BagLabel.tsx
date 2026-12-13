import {
  AccessibleIcon,
  CopyButton,
  Inline,
  QRCode,
  Segmented,
  Stack,
} from "@sharpen/ui";
import { Luggage } from "lucide-react";
import { useState } from "react";
import { encode } from "uqr";

export default function BagLabel() {
  const [bag, select] = useState("12");
  const code = `BAG-${bag}`;
  const matrix = encode(code, { border: 0, ecc: "M" }).data;
  return (
    <Stack>
      <Segmented
        label="Jersey"
        value={bag}
        onValueChange={select}
        options={["12", "8", "27"].map((value) => ({ value, label: value }))}
      />
      <Inline gap="md">
        <QRCode label={`QR code for ${code}`} matrix={matrix} />
        <Stack gap="sm">
          <Inline>
            <AccessibleIcon icon={Luggage} label="Bag number" />
            <code>{code}</code>
          </Inline>
          <CopyButton text={code}>Copy code</CopyButton>
        </Stack>
      </Inline>
    </Stack>
  );
}
