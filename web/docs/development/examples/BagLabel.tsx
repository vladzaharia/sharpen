import { CopyButton, QRCode, Segmented } from "@sharpen/ui";
import { Luggage } from "lucide-react";
import { useState } from "react";
import { encode } from "uqr";

export default function BagLabel() {
  const [bag, select] = useState("12");
  const code = `BAG-${bag}`;
  const matrix = encode(code, { border: 0, ecc: "M" }).data;
  return (
    <div className="stack">
      <Segmented
        label="Jersey"
        value={bag}
        onValueChange={select}
        options={["12", "8", "27"].map((value) => ({ value, label: value }))}
      />
      <div className="actions">
        <QRCode label={`QR code for ${code}`} matrix={matrix} />
        <div className="stack">
          <span className="actions">
            <Luggage role="img" aria-label="Bag number" size={18} />
            <code>{code}</code>
          </span>
          <CopyButton text={code}>Copy code</CopyButton>
        </div>
      </div>
    </div>
  );
}
