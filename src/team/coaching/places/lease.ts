import { constantTimeEqual } from "better-auth/crypto";
import { base64url, hex } from "../../../bytes";
import { sha256Hex } from "../../../sha256";
import type { Dispatch } from "../jobs";

const minute = 60_000;
/** How long a place may take to begin, say nothing, and read. */
export const limits = {
  own: { begin: 2 * minute, silent: 6 * minute, read: 120 * minute },
  card: { begin: 5 * minute, silent: 2 * minute, read: 60 * minute },
};
/** An offer nobody takes: the place asks every 30 seconds, so it missed three. */
export const offerWait = 90_000;
/** A place not heard of for this long, three of its asks, is not there. */
export const gone = 90_000;
const pauseWait = 15 * minute;
const holdWait = 25_000;
/** Calls a place has in hand at once. */
export const inHand = 6;
export const maxPieces = 4;
export const maxPiece = 64 * 1024 ** 2;
/** A piece up to this size comes with its message, a larger one by way of R2. */
export const maxInline = 1024 ** 2;
const maxPut = 120_000_000;
/** What the film program may say in a header of its answer, and at most how long. */
export const saidHeaders = { "X-Hone-Program": 64 };
const putHeaders = [
  "X-Hone-Object",
  "X-Hone-Part",
  "X-Hone-File",
  "X-Hone-Of",
  "X-Hone-Block",
  "X-Hone-At",
  "X-Hone-Seconds",
  "X-Hone-Last",
];

export type Place = keyof typeof limits | "container";
export const endings = ["walls", "busy", "program", "stopped"] as const;
export type Ending =
  | (typeof endings)[number]
  /** Never taken or never begun, silent, or out of time. */
  | "start"
  | "silent"
  | "time"
  /** Another film program began on the same lease, or not the one of this release. */
  | "again"
  | "package"
  | "done";
export type Lease = {
  n: number;
  place: Place;
  package?: string;
  opened: number;
  /** The job's own end, which no lease outlives. */
  deadline: number;
  /** The SHA-256 of the pass. The pass itself is never stored. */
  pass?: string;
  handed?: number;
  until?: number;
  program?: string;
  seen?: number;
  /** The runner started again in a silence, which is counted from here. */
  restarted?: number;
  paused?: number;
  /** `delivered`: it ended with the result the job was for. */
  ended?: { why: Ending; at: number; delivered?: true };
  /** The last finished step of moving on: 1 ended, 2 nothing under way, 3 its folder deleted. */
  step?: 1 | 2 | 3;
};
export type Handed = { lease: string; pass: string; until: number };

/** A place's message, its form already checked. `bad` is one that failed: only the right pass is told how. */
export type Message =
  | { do: "bad"; status: number }
  /** Whether the pass opens the lease, before a body is read. */
  | { do: "enter" }
  | { do: "begin"; package: string; program: string; walls: boolean }
  | { do: "calls"; have: string[]; paused: boolean }
  | { do: "body"; id: string }
  | { do: "piece"; id: string; piece: Piece }
  | { do: "landed"; id: string; piece: Piece; held: Held }
  | { do: "end"; why: (typeof endings)[number] };
export type Piece = {
  k: number;
  of: number;
  size: number;
  status: number;
  type: string;
  headers: Record<string, string>;
};
/** Where a piece is, in R2 or here. `mark` tells whether a repeated one holds the same. */
export type Held = {
  mark: string;
  key?: string;
  bytes?: Uint8Array<ArrayBuffer>;
};
type Kept = Piece & Held;
/** What all pieces of one answer have in common. */
const common = ({ of, status, type, headers }: Piece) =>
  JSON.stringify([of, status, type, headers]);
export type Answer = {
  status: number;
  json?: object;
  body?: ReadableStream;
  type?: string;
  length?: number;
  /** Where the piece goes in R2. */
  key?: string;
  /** The piece counts. Any other is deleted again by the one who wrote it. */
  kept?: true;
  /** With 410: the lease that asked had delivered its result. */
  delivered?: true;
};

/** What the film program gets with a call. `open` is asked again when a transfer broke off. */
export type Put = {
  length: number;
  sha?: string;
  open(): Promise<ReadableStream>;
};
export type Ask = {
  method?: string;
  headers?: HeadersInit;
  body?: string | Put;
  signal?: AbortSignal;
};
/** A file of a bucket: the one just read is sent first, any later try reads it anew. */
export function stored(
  bucket: R2Bucket,
  key: string,
  { size, body }: R2ObjectBody,
  sha?: string,
): Put {
  let first: ReadableStream | undefined = body;
  return {
    length: size,
    ...(sha && { sha }),
    open: async () => {
      const file = first ?? (await bucket.get(key))?.body;
      first = undefined;
      if (!file) throw new Error("A file is gone");
      return file;
    },
  };
}
/** For a program that is asked with `fetch` itself. */
export const opened = async ({ body, ...init }: Ask): Promise<RequestInit> => ({
  ...init,
  ...(body !== undefined && {
    body: typeof body === "string" ? body : await body.open(),
  }),
});
type Call = {
  /** The lease it belongs to. */
  n: number;
  about: { id: string; type: string };
  put?: Put;
  pieces: Map<number, Kept>;
  resolve(answer: Response): void;
  reject(why: Error): void;
  signal?: AbortSignal;
};

/** What the leases need of the runner that holds them. */
export type Holder = {
  id: string;
  storage: DurableObjectStorage;
  film: R2Bucket;
  /** Done when no write of a final file is under way any more. */
  settled(): Promise<unknown>;
  /** A lease just ended: `settle` is due at once. */
  ended(): void;
};

/** What a place is chosen by. */
export type Leaving = {
  request: Pick<Dispatch["request"], "recording" | "feeds">;
  previous?: Dispatch["previous"];
};
/** Only the container opens a film somebody uploaded, or one read before, which may have been one. */
export const leaves = ({ request, previous }: Leaving) =>
  !!request.recording && !request.feeds.length && !previous;

/** The moments at which a lease ends by itself. */
function ends(lease: Lease): [number, Ending][] {
  if (lease.place === "container") return [];
  const { begin, silent } = limits[lease.place];
  if (!lease.handed || !lease.until)
    return [[lease.opened + offerWait, "start"]];
  return [
    [lease.until, "time"],
    lease.program
      ? [
          Math.max(lease.seen ?? lease.handed, lease.restarted ?? 0) + silent,
          "silent",
        ]
      : [lease.handed + begin, "start"],
    ...(lease.paused
      ? [[lease.paused + pauseWait, "busy"] as [number, Ending]]
      : []),
  ];
}

/**
 * The leases of one film job. One place at a time reads it: the lease before is over, with its calls, its writes and
 * its folder, before the next is made, also when the runner stops in between.
 *
 * A final file carries the lease's number in its key, or is named by checksum in an index written last: a write of a
 * runner that is gone can still land.
 */
export class Leases {
  #holder: Holder;
  #calls = new Map<string, Call>();
  /** Answered calls, so that a repeated last piece is no error. */
  #answered = new Map<string, Map<number, Kept>>();
  #wake?: () => void;
  #settling = Promise.resolve();
  #turn = 0;
  constructor(holder: Holder) {
    this.#holder = holder;
    const lease = this.current();
    // Once in a silence: an idle runner stops and starts too, and the place would never be given up.
    if (lease?.seen && lease.seen > (lease.restarted ?? 0))
      this.#save({ ...lease, restarted: Date.now() });
  }

  #all() {
    return this.#holder.storage.kv.get<Lease[]>("leases") ?? [];
  }
  #save(lease: Lease) {
    this.#holder.storage.kv.put(
      "leases",
      this.#all().map((l) => (l.n === lease.n ? lease : l)),
    );
  }
  /** The lease that counts now. */
  current(): Lease | undefined {
    const last = this.#all().at(-1);
    return last?.ended ? undefined : last;
  }
  /** The newest one, also after its end. */
  last(): Lease | undefined {
    this.#check();
    return this.#all().at(-1);
  }
  /** Whether the place of the newest one was there a moment ago, with the film program of today. Undefined: it never took it. */
  there(current: string): boolean | undefined {
    const lease = this.last();
    const seen = lease?.seen ?? lease?.handed;
    if (seen === undefined) return;
    return (
      !lease?.paused && lease?.package === current && Date.now() - seen <= gone
    );
  }
  /** The object begins another job: the places of the one before are not counted. */
  async anew() {
    this.end("stopped");
    await this.settle();
    this.#holder.storage.kv.delete("leases");
  }
  /** Places this job had. None gets it twice. */
  had(): Place[] {
    return this.#all().map(({ place }) => place);
  }
  /** When `settle` is due: the current lease ends if nothing more is heard, or an ended one has steps left. */
  due(): number | undefined {
    const lease = this.#all().at(-1);
    if (lease?.ended) return lease.step === 3 ? undefined : lease.ended.at;
    const at = lease ? ends(lease).map(([when]) => when) : [];
    return at.length ? Math.min(...at) : undefined;
  }

  /** Makes the next lease. `fresh` sets the job's status and transfers back to zero, in the same write. */
  async open(
    place: Place,
    job: Leaving,
    { package: program, deadline }: { package?: string; deadline: number },
    fresh: () => void,
  ): Promise<Lease> {
    if (place !== "container" && !(leaves(job) && program))
      throw new Error("Only the container reads this film");
    await this.settle();
    const before = this.#all();
    if (before.some((l) => l.step !== 3 || l.place === place))
      throw new Error("The job has a place, or had this one");
    const lease: Lease = {
      n: before.length + 1,
      place,
      ...(program && { package: program }),
      opened: Date.now(),
      deadline,
    };
    this.#answered.clear();
    this.#holder.storage.transactionSync(() => {
      this.#holder.storage.kv.put("leases", [...before, lease]);
      fresh();
    });
    return lease;
  }

  /**
   * The pass of the open lease, only for the place it was made for. Until that place begins, asking again gets the
   * offer again with a new pass; nobody begins in time and the lease ends.
   */
  hand(place: keyof typeof limits): Handed | null {
    this.#check();
    const lease = this.current();
    if (lease?.place !== place || lease.program) return null;
    const pass = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const handed = lease.handed ?? Date.now();
    const until =
      lease.until ?? Math.min(handed + limits[place].read, lease.deadline);
    this.#save({
      ...lease,
      pass: sha256Hex(new TextEncoder().encode(pass)),
      handed,
      until,
    });
    return { lease: `${this.#holder.id}.${lease.n}`, pass, until };
  }

  /** Ends this place's open lease once it has begun, or with `offered` also before. Without it the place has asked for
   * work anew: it came back from being down, and the job is lost as if it were silent. */
  drop(place: keyof typeof limits, offered = false): boolean {
    this.#check();
    const lease = this.current();
    if (lease?.place !== place || !(offered || lease.program)) return false;
    this.end(offered ? "stopped" : "silent");
    return true;
  }

  /** Step 1. From here on its pass opens nothing. */
  end(why: Ending, delivered = false) {
    const lease = this.current();
    if (!lease) return;
    const ended = { why, at: Date.now(), ...(delivered && { delivered }) };
    this.#save({ ...lease, ended: ended as Lease["ended"], step: 1 });
    this.#drop();
    this.#holder.ended();
  }
  #check() {
    const lease = this.current();
    if (!lease) return;
    const now = Date.now();
    const over = ends(lease).find(([when]) => now >= when);
    if (over) this.end(over[1]);
  }
  #drop() {
    const why = new Error("The lease ended");
    const calls = [...this.#calls.values()];
    this.#calls.clear();
    for (const call of calls) call.reject(why);
    this.#wake?.();
  }

  /** Ends a lease whose time is up and finishes what is left of the ones before. */
  settle(): Promise<void> {
    this.#check();
    // One after the other, and a failed one keeps none from trying again.
    this.#settling = this.#settling.catch(() => {}).then(() => this.#move());
    return this.#settling;
  }
  async #move() {
    for (const lease of this.#all()) {
      if (!lease.ended || lease.step === 3) continue;
      if (lease.step !== 2) {
        await this.#holder.settled();
        this.#save({ ...lease, step: 2 });
      }
      await this.#clear(lease.n);
      this.#save({ ...lease, step: 3 });
    }
  }
  #folder(n: number) {
    return `lease/${this.#holder.id}/${n}/`;
  }
  async #clear(n: number) {
    const { film } = this.#holder;
    let more = true;
    while (more) {
      const { objects, truncated } = await film.list({
        prefix: this.#folder(n),
      });
      if (objects.length) await film.delete(objects.map(({ key }) => key));
      more = truncated;
    }
  }

  /** Asks the film program of lease `n`, as `fetch` asks the one in the container. No later lease hears of it. */
  async ask(n: number, path: string, init: Ask = {}): Promise<Response> {
    const lease = this.current();
    if (lease?.n !== n || !lease.program)
      throw new Error("The lease does not read this film");
    const { method = "GET", body } = init;
    const given = new Headers(init.headers);
    const put: Put | undefined =
      typeof body === "string"
        ? {
            length: new TextEncoder().encode(body).length,
            open: async () => new Response(body).body as ReadableStream,
          }
        : body;
    if (put && put.length > maxPut) throw new Error("Too large for a call");
    const headers = Object.fromEntries(
      putHeaders.flatMap((name) => {
        const value = given.get(name);
        return value === null ? [] : [[name, value]];
      }),
    );
    const id = hex(crypto.getRandomValues(new Uint8Array(8)));
    const { signal } = init;
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const about = {
        id,
        method,
        path,
        type: given.get("Content-Type") ?? "",
        length: put?.length ?? 0,
        ...(put?.sha && { sha: put.sha }),
        ...(Object.keys(headers).length && { headers }),
      };
      const call: Call = {
        n,
        about,
        put,
        pieces: new Map(),
        resolve,
        reject,
        signal,
      };
      this.#calls.set(id, call);
      signal?.addEventListener("abort", () => {
        // What it already sent goes now. After the lease's end the folder does.
        if (!this.#calls.delete(id)) return;
        reject(signal.reason);
        this.#remove(call);
        this.#wake?.();
      });
      this.#wake?.();
    });
  }
  async #remove({ pieces }: Pick<Call, "pieces">) {
    const keys = [...pieces.values()].flatMap(({ key }) => key ?? []);
    // The folder is deleted with the lease in any case.
    if (keys.length) await this.#holder.film.delete(keys).catch(() => {});
  }
  /** The whole answer. What lies in R2 is read as it is taken, and deleted behind it. */
  #respond(call: Call) {
    const pieces = [...call.pieces.values()].sort((a, b) => a.k - b.k);
    const [{ status, type, headers }] = pieces as [Kept, ...Kept[]];
    const size = pieces.reduce((sum, piece) => sum + piece.size, 0);
    const init = {
      status,
      headers: {
        ...headers,
        ...(type && { "Content-Type": type }),
        ...(status !== 204 && { "Content-Length": String(size) }),
      },
    };
    if (!size) return new Response(null, init);
    const { readable, writable } = new FixedLengthStream(size);
    const response = new Response(readable, init);
    const { n, signal } = call;
    const pass = async () => {
      for (const { key, bytes, size } of pieces) {
        if (!size) continue;
        if (this.current()?.n !== n) throw new Error("The lease ended");
        const { body } = key
          ? ((await this.#holder.film.get(key)) ?? {})
          : new Response(bytes);
        if (!body) throw new Error("A piece is gone");
        await body.pipeTo(writable, { preventClose: true, signal });
      }
      await this.#remove(call);
      await writable.close();
    };
    pass().catch(async (error) => {
      await writable.abort(error).catch(() => {});
      await this.#remove(call);
    });
    return response;
  }

  #admit(n: number, hash: string): Lease | number {
    const known = this.#all()[n - 1];
    if (!known?.pass || !constantTimeEqual(hash, known.pass)) return 404;
    this.#check();
    const lease = this.current();
    if (lease?.n !== n) return 410;
    const seen = { ...lease, seen: Date.now() };
    this.#save(seen);
    return seen;
  }
  #gone(n: number): Answer {
    const delivered = this.#all()[n - 1]?.ended?.delivered;
    return { status: 410, ...(delivered && { delivered }) };
  }
  /** Every message with a pass comes here, `hash` being the pass's SHA-256. */
  async answer(n: number, hash: string, message: Message): Promise<Answer> {
    const lease = this.#admit(n, hash);
    if (typeof lease === "number")
      return lease === 410 ? this.#gone(n) : { status: lease };
    if (message.do === "bad") return { status: message.status };
    if (message.do === "enter") return { status: 204 };
    if (message.do === "end") {
      this.end(message.why);
      return { status: 204 };
    }
    if (message.do === "begin") {
      const { program, walls } = message;
      const why = !walls
        ? "walls"
        : message.package !== lease.package
          ? "package"
          : lease.program && lease.program !== program && "again";
      if (why) {
        this.end(why);
        return { status: 410 };
      }
      this.#save({ ...lease, program });
      return { status: 200, json: { until: lease.until } };
    }
    if (!lease.program) return { status: 409 };
    if (message.do === "calls") return this.#hold(lease, message);
    const call = this.#calls.get(message.id);
    if (message.do === "body") {
      if (!call?.put) return { status: 409 };
      return {
        status: 200,
        type: call.about.type,
        length: call.put.length,
        body: await call.put.open(),
      };
    }
    const { id, piece } = message;
    const program = piece.headers["X-Hone-Program"];
    if (program && program !== lease.program) {
      this.end("again");
      return { status: 410 };
    }
    const pieces = call?.pieces ?? this.#answered.get(id);
    if (!pieces) return { status: 409 };
    // The program broke off in the middle of its answer: this stands for all of it.
    const broke = call && piece.status === 599 && piece.of === 1 && !piece.size;
    const [other] = pieces.values();
    if (other && !broke && common(other) !== common(piece))
      return { status: 400 };
    if (message.do === "piece") {
      const part = hex(crypto.getRandomValues(new Uint8Array(4)));
      return {
        status: 200,
        key: `${this.#folder(n)}${id}/${piece.k}.${part}`,
      };
    }
    const { held } = message;
    if (broke) {
      void this.#remove(call);
      pieces.clear();
    }
    // The first whole one stands. One that holds something else is told so.
    const first = pieces.get(piece.k);
    if (first) return { status: first.mark === held.mark ? 204 : 409 };
    pieces.set(piece.k, { ...piece, ...held });
    if (call && pieces.size === piece.of) {
      this.#calls.delete(id);
      this.#answered.set(
        id,
        new Map([...pieces].map(([k, p]) => [k, { ...p, bytes: undefined }])),
      );
      try {
        call.resolve(this.#respond(call));
      } catch (error) {
        call.reject(error as Error);
        void this.#remove(call);
      }
      // There is room in hand for the next.
      this.#wake?.();
    }
    return { status: 204, kept: true };
  }

  async #hold(
    { n, paused, ...lease }: Lease,
    message: Extract<Message, { do: "calls" }>,
  ): Promise<Answer> {
    this.#save({
      ...lease,
      n,
      ...(message.paused && { paused: paused ?? Date.now() }),
    });
    // The newest request is the one that is answered.
    const turn = ++this.#turn;
    this.#wake?.();
    const { have } = message;
    const held = Date.now() + holdWait;
    for (;;) {
      if (this.current()?.n !== n) return this.#gone(n);
      if (turn !== this.#turn) return { status: 204 };
      const drop = have.filter((id) => !this.#calls.has(id));
      const calls = [...this.#calls]
        .filter(([id]) => !have.includes(id))
        .slice(0, inHand - have.length + drop.length)
        .map(([, { about }]) => about);
      if (calls.length || drop.length)
        return { status: 200, json: { calls, drop } };
      const left = held - Date.now();
      if (left <= 0) return { status: 204 };
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
        timer = setTimeout(resolve, left);
      });
      clearTimeout(timer);
    }
  }
}
