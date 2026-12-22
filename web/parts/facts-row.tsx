import { Car, Clock, MapPin, Shirt } from "lucide-react";
import { DescriptionList, Facts, KeyValue } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Facts: () => (
    <Facts
      items={[
        { text: "Rink 2", sign: <MapPin />, href: "#rink" },
        { text: "Leave by 8:30", sign: <Car /> },
        { text: "Dark jerseys", sign: <Shirt />, tone: "warning" },
        {
          text: "Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators",
          icon: Clock,
        },
      ]}
    />
  ),
  Pairs: () => (
    <DescriptionList>
      <KeyValue label="Arrive">7 PM</KeyValue>
      <KeyValue label="On ice">7:30 PM</KeyValue>
      <KeyValue label="Locker room">
        Alexandra Konstantinopoulos-Vanderberg of the Thursday Night Senators
      </KeyValue>
    </DescriptionList>
  ),
};
