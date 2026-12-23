import type { SessionConfig } from "../../src/model";
import {
  changeCheck,
  slotCancelled,
  slotCard,
} from "../../src/sharpening/discord-slot";
import type { Scene } from "./scene";

const config: SessionConfig = {
  id: "session",
  guildId: "100000000000000002",
  channelId: "100000000000000003",
  creatorId: "100000000000000004",
  description: "Ice Owls vs Northshore",
  startsAt: 1_923_000_000,
  capacity: 5,
  priorityRoleId: null,
  publicAt: null,
};
const post = "https://discord.com/channels/1/2/3";

const scenes: Scene[] = [
  {
    page: "04",
    title: "In and back",
    message: slotCard(config, { slot: 2, hollow_id: "radius-1_2" }, post),
  },
  {
    page: "04",
    title: "A hollow he has never skated on",
    message: changeCheck(
      "radius-1_2",
      "radius-3_8",
      "sharpen:confirm-hollow:1",
      "sharpen:revise-hollow:1",
    ),
  },
  {
    page: "04",
    title: "A hollow change",
    message: slotCard(
      config,
      { slot: 2, hollow_id: "radius-3_8", hollow_change: 1 },
      post,
    ),
  },
  { page: "04", title: "Cancelled by him", message: slotCancelled(config, 2) },
];
export default scenes;
