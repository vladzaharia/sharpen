import { MapPin, Shirt } from "lucide-react";
import { Block, Net, Sweater } from "../../packages/ui/src";
import type { States } from "./main";

const onIce = (
  <a href="#rink">
    <span>
      <MapPin aria-hidden />
      Rink 2, Room 3
    </span>
    <span>
      <Shirt aria-hidden />
      Dark
    </span>
  </a>
);
const left = (
  <p>
    <b>8 min</b>left to ask
  </p>
);
const Goalie = () => (
  <Sweater
    side="back"
    number="6"
    name="Gaffney"
    colors={{ primary: "#04182e", secondary: "#7fd6f7" }}
    label="Gaffney, 6"
  />
);
const heading = { name: "No goalie", fact: "9:30 PM" };

export const states: States = {
  Empty: () => (
    <Block id="empty" paint="trouble" shut={heading}>
      <Net ice={onIce}>{left}</Net>
    </Block>
  ),
  "Someone in it": () => (
    <Block id="full" paint="accent" shut={heading}>
      <Net ice={<p>There by 9:15</p>}>
        <Goalie />
      </Net>
    </Block>
  ),
  "On snow, without a line": () => (
    <Block id="snow" paint="snow" shut={heading}>
      <Net>{left}</Net>
    </Block>
  ),
  "Long words": () => (
    <Block id="long" paint="steel" shut={heading}>
      <Net
        ice={
          <a href="#rink">
            <span>
              <MapPin aria-hidden />
              Lakeside Community Ice Center, Rink 2
            </span>
            <span>Dark</span>
          </a>
        }
      >
        <p>
          <b>2 h 45 min</b>until the substitute list opens for everyone
        </p>
      </Net>
    </Block>
  ),
};
