import { expect, it } from "vitest";
import { filmProtocol } from "../src/team/coaching/budget-pricing";
import server from "../video/processor/server.py?raw";

it("numbers the film program's answers as the Workshop expects them", () => {
  const sent = [...server.matchAll(/"protocol": (\d+)/g)].map(([, n]) =>
    Number(n),
  );
  expect(sent).toEqual([filmProtocol, filmProtocol]);
});
