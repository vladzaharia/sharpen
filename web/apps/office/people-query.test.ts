import { afterEach, expect, test, vi } from "vitest";
import { PEOPLE_PAGE, peopleQuery } from "./people-query";

const TOTAL = PEOPLE_PAGE * 2 + 5;

function serve() {
  const asked: number[] = [];
  vi.stubGlobal("location", new URL("https://office.test/people"));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(
      input instanceof Request ? input.url : String(input),
      location.origin,
    );
    const offset = Number(url.searchParams.get("offset"));
    asked.push(offset);
    return Response.json({
      guildId: "1",
      total: TOTAL,
      people: Array.from(
        { length: Math.max(0, Math.min(PEOPLE_PAGE, TOTAL - offset)) },
        (_, index) => ({ ref: String(offset + index) }),
      ),
    });
  });
  return asked;
}

const read = (values: Record<string, string>) =>
  peopleQuery("1", values).queryFn?.({
    signal: new AbortController().signal,
  } as never);

afterEach(() => vi.unstubAllGlobals());

test("a longer list holds every person read up to the offset", async () => {
  const asked = serve();
  const first = await read({});
  expect(first?.people).toHaveLength(PEOPLE_PAGE);
  expect(asked).toEqual([0]);

  asked.length = 0;
  const all = await read({ offset: String(PEOPLE_PAGE * 2) });
  expect(asked.sort((a, b) => a - b)).toEqual([0, 100, 200]);
  expect(all?.people.map((person) => person.ref)).toEqual(
    Array.from({ length: TOTAL }, (_, index) => String(index)),
  );
  expect(all?.total).toBe(TOTAL);
});

test("an address far past the end reads only the pages the total needs", async () => {
  const asked = serve();
  const all = await read({ offset: "9900" });
  expect(asked.sort((a, b) => a - b)).toEqual([0, 100, 200]);
  expect(all?.people).toHaveLength(TOTAL);
});
