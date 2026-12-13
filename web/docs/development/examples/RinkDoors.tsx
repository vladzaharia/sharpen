import { Accordion, Disclosure } from "@sharpen/ui";

export default function RinkDoors() {
  return (
    <Accordion label="Rink entrances">
      <Disclosure summary="North rink">
        <p>Gate 2, beside the bus stop</p>
        <Disclosure summary="Parking">Lot B on Pine Street</Disclosure>
      </Disclosure>
      <Disclosure summary="South rink">
        <p>Main doors on Lake Avenue</p>
      </Disclosure>
    </Accordion>
  );
}
