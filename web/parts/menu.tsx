import { Ban, MapPin, MessageCircle } from "lucide-react";
import {
  Accordion,
  Button,
  Disclosure,
  Menu,
  MenuItem,
  MenuLink,
  Popover,
} from "../../packages/ui/src";
import type { States } from "./main";

const wanted = new URLSearchParams(location.search).get("open");

export const states: States = {
  Menu: () => (
    <Menu
      label="Hollander"
      align="start"
      defaultOpen={wanted === "Menu"}
      trigger={<Button>Hollander</Button>}
    >
      <MenuItem>
        <MessageCircle aria-hidden />
        <span>Message Hollander</span>
      </MenuItem>
      <MenuLink href="#rink">
        <MapPin aria-hidden />
        <span>
          Rink 1<small>Lakeside Hockey</small>
        </span>
      </MenuLink>
      <MenuItem disabled>Offer the spot</MenuItem>
      <hr />
      <MenuItem destructive>
        <Ban aria-hidden />
        <span>Block Hollander</span>
      </MenuItem>
    </Menu>
  ),
  Popover: () => (
    <Popover
      label="Hollow"
      align="start"
      defaultOpen={wanted === "Popover"}
      trigger={<Button>Hollow</Button>}
    >
      <p>A deeper hollow bites more and glides less.</p>
      <Button>Change</Button>
    </Popover>
  ),
  Accordion: () => (
    <Accordion label="Rinks">
      <Disclosure summary="North rink" open>
        <p>Main doors on Lake Avenue.</p>
      </Disclosure>
      <Disclosure summary="South rink">
        <p>Use the side door.</p>
      </Disclosure>
    </Accordion>
  ),
  Disclosure: () => (
    <Disclosure summary="Parking, which fills up long before the late games start">
      <p>Lot B on Pine Street.</p>
    </Disclosure>
  ),
};
