import type { Message } from "../../src/protocol";

/** A real payload, named after the drawn scene it is laid beside: the design's page and the shot's title. */
export interface Scene {
  page: string;
  title: string;
  message: Message;
}
