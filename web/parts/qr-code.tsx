import { QRCode } from "../../packages/ui/src";
import type { States } from "./main";

const matrix = Array.from({ length: 21 }, (_, y) =>
  Array.from({ length: 21 }, (_, x) => (x * 7 + y * 3 + x * y) % 5 < 2),
);

export const states: States = {
  Code: () => <QRCode label="Bag label" matrix={matrix} />,
};
