import {
  Clock3,
  DoorOpen,
  Ellipsis,
  MapPin,
  Navigation,
  Phone,
  Shirt,
  SquarePen,
  Users,
} from "lucide-react";
import {
  type CSSProperties,
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useState,
} from "react";
import {
  Block,
  ComponentProvider,
  Crest,
  type Leaving,
  Poster,
  Stack,
} from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import "./pages.css";

const owls = {
  name: "Ice Owls",
  initials: "IO",
  colour: "#7fd6f7",
};
const north = { name: "Northshore", initials: "N", colour: "#1ba676" };
const barn = { name: "Barn Owls", initials: "BO", colour: "#8c2b1c" };
const hawks = { name: "Fog Hawks", initials: "FH", colour: "#14607a" };

export const teams = {
  owls: { team: "#7fd6f7", second: "#04182e" },
  deep: { team: "#7fd6f7", second: "#12355f", deep: true },
  north: { team: "#1ba676", second: "#00140d" },
  barn: { team: "#f3d9a4", second: "#43120b" },
  hawks: { team: "#14607a", second: "#ffffff" },
} satisfies Record<string, Paint>;
export const crests = {
  owls: <Crest team={owls} size={32} decorative />,
  north: <Crest team={north} size={32} decorative />,
  barn: <Crest team={barn} size={32} decorative />,
  hawks: <Crest team={hawks} size={32} decorative />,
};

export const Facts = ({ children }: { children: ReactNode }) => (
  <ul className="parts-pages__facts">{children}</ul>
);
export const Foot = ({ children }: { children: ReactNode }) => (
  <div className="parts-pages__foot">{children}</div>
);
/** In the frame, the real button for what the page touches. */
export const DetailsHere = createContext<ReactNode>(null);
export const Quiet = ({
  acts,
}: {
  acts: [ReactNode, string, (() => void)?][];
}) => {
  const details = useContext(DetailsHere);
  return (
    <div className="parts-pages__quiet">
      {acts.map(([sign, name, press]) =>
        details && name === "Details" ? (
          <Fragment key={name}>{details}</Fragment>
        ) : (
          <button type="button" key={name} onClick={press}>
            {sign}
            {name}
          </button>
        ),
      )}
    </div>
  );
};
export const Main = ({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick?(): void;
}) => (
  <button type="button" className="parts-pages__main" onClick={onClick}>
    {children}
  </button>
);
export const Answer = ({ onAnswer }: { onAnswer?(answer: string): void }) => (
  <div className="parts-pages__answer">
    {["In", "Maybe", "Out"].map((name) => (
      <button type="button" key={name} onClick={() => onAnswer?.(name)}>
        {name}
      </button>
    ))}
  </div>
);
const Time = ({ time, suffix }: { time: string; suffix: string }) => (
  <time className="parts-pages__time">
    {time} <span>{suffix}</span>
  </time>
);
export const Drop = ({
  time,
  suffix,
}: {
  time: string;
  suffix: "AM" | "PM";
}) => (
  <>
    <Time time={time} suffix={suffix} />
    <small>Puck drop</small>
  </>
);
const rink = (
  <div className="parts-pages__rink">
    <b>0:37</b>
  </div>
);
const versus = (
  <>
    {crests.owls}
    {crests.north}
  </>
);

type Jobs = Record<
  string,
  (done: (how?: Leaving) => void) => React.ReactElement
>;

const home: Jobs = {
  tonight: () => (
    <Block
      key="tonight"
      id="tonight"
      paint="accent"
      pinned
      shut={{ sign: crests.owls, name: "Tonight, leave 8:30", fact: "In" }}
      opened={{
        sign: versus,
        name: "vs Northshore",
        fact: <Drop time="9:30" suffix="PM" />,
      }}
    >
      <Poster cap={0.2} lede="Leave in 2 h 45 min" lines={["8:30"]} />
      <Facts>
        <li>
          <MapPin size={20} />
          <a href="#rink">Iceplex Rink 2</a>
        </li>
        <li>
          <DoorOpen size={20} />
          <a href="#room">Locker room 3</a>
        </li>
        <li>
          <Clock3 size={20} />
          Arrive 9:00
        </li>
        <li>
          <Shirt size={20} />
          Dark jersey
        </li>
        <li>
          <Users size={20} />
          11 skaters, 1 goalie
        </li>
      </Facts>
      <Foot>
        <Answer />
        <Quiet
          acts={[
            [<Clock3 key="s" />, "Running late"],
            [<SquarePen key="s" />, "Add note"],
            [<Navigation key="s" />, "Directions"],
            [<Ellipsis key="s" />, "Details"],
          ]}
        />
      </Foot>
    </Block>
  ),
  sub: (done) => (
    <Block
      key="sub"
      id="sub"
      paint={teams.barn}
      shut={{ sign: crests.barn, name: "Can you sub?", fact: "Sun 7:15" }}
      opened={{
        sign: crests.barn,
        name: "vs Wolves",
        fact: <Drop time="7:15" suffix="PM" />,
      }}
    >
      <Poster
        lede={
          <>
            <span>Vic asks</span>
            <small>Answer by Fri 8:00 PM</small>
          </>
        }
        lines={["Can you", "sub?"]}
      />
      <Facts>
        <li>
          <MapPin size={20} />
          Iceplex Rink 1
        </li>
        <li>
          <Clock3 size={20} />
          Arrive 6:45
        </li>
      </Facts>
      <Foot>
        <Answer onAnswer={() => done()} />
        <Quiet
          acts={[
            [<Navigation key="s" />, "Directions"],
            [<Ellipsis key="s" />, "Withdraw", () => done("withdrawn")],
          ]}
        />
      </Foot>
    </Block>
  ),
  reply: (done) => (
    <Block
      key="reply"
      id="reply"
      paint={teams.hawks}
      shut={{
        sign: crests.hawks,
        name: "Fog Hawks, in or out?",
        fact: "Wed 23",
      }}
      opened={{
        sign: crests.hawks,
        name: "vs Fog Hawks",
        fact: <Drop time="8:15" suffix="PM" />,
      }}
    >
      <Poster lines={["In or out?"]} lede="Wednesday" />
      <Facts>
        <li>
          <MapPin size={20} />
          Iceplex Rink 1
        </li>
      </Facts>
      <Foot>
        <Answer onAnswer={() => done()} />
      </Foot>
    </Block>
  ),
  goal: (done) => (
    <Block
      key="goal"
      id="goal"
      paint="snow"
      shut={{ sign: <Users />, name: "Your goal", art: rink }}
      opened={{ sign: <Users />, name: "Your goal", fact: "Sun 13" }}
    >
      <Poster lines={["Beat Wolves"]} aside="4–2" />
      <Foot>
        <Main onClick={() => done()}>Got it</Main>
      </Foot>
    </Block>
  ),
};

const gameday: Jobs = {
  goalie: (done) => (
    <Block
      key="goalie"
      id="goalie"
      paint="trouble"
      shut={{ sign: <Users />, name: "No goalie", fact: "8 min to ask" }}
      opened={{
        sign: versus,
        name: "vs Northshore",
        fact: <Drop time="9:30" suffix="PM" />,
      }}
    >
      <Poster lines={["No goalie"]} cap={0.112} />
      <div className="parts-pages__net">
        <Poster lines={["8 min"]} cap={0.07} />
      </div>
      <Facts>
        <li>
          <Users size={20} />6 F and 5 D in
        </li>
      </Facts>
      <Foot>
        <Main onClick={() => done()}>Find goalie</Main>
        <Quiet
          acts={[
            [<SquarePen key="s" />, "Lineup"],
            [<Users key="s" />, "Roll call"],
            [<Phone key="s" />, "Call Dee"],
            [<Ellipsis key="s" />, "Details"],
          ]}
        />
      </Foot>
    </Block>
  ),
  pat: (done) => (
    <Block
      key="pat"
      id="pat"
      paint={teams.owls}
      shut={{ sign: <Users />, name: "Pat, in or out?", fact: "No reply" }}
    >
      <Poster lines={["Pat"]} />
      <Foot>
        <Answer onAnswer={() => done()} />
      </Foot>
    </Block>
  ),
  water: (done) => (
    <Block
      key="water"
      id="water"
      paint={teams.deep}
      shut={{ sign: <Users />, name: "Who has water?", fact: "Open" }}
    >
      <Poster lines={["Water"]} />
      <Foot>
        <Main onClick={() => done()}>I bring it</Main>
      </Foot>
    </Block>
  ),
  cues: (done) => (
    <Block
      key="cues"
      id="cues"
      paint="warning"
      quiet
      shut={{ sign: <Users />, name: "Bench cues", fact: "Northshore" }}
    >
      <Poster lines={["Weather delay"]} />
      <Foot>
        <Main onClick={() => done()}>Done</Main>
      </Foot>
    </Block>
  ),
  roll: (done) => (
    <Block
      key="roll"
      id="roll"
      paint="snow"
      shut={{ sign: <Users />, name: "Roll call", fact: "6 of 11" }}
    >
      <Poster lines={["6 of 11"]} />
      <Foot>
        <Main onClick={() => done()}>Done</Main>
      </Foot>
    </Block>
  ),
};

const game: Jobs = {
  game: () => (
    <Block
      key="game"
      id="game"
      paint="accent"
      shut={{ sign: versus, name: "Tonight", fact: "9:30" }}
      opened={{ name: "Tonight, Thu Dec 17", fact: "in 3 h 45 min" }}
    >
      <Poster
        lines={["Northshore"]}
        aside={<Time time="9:30" suffix="PM" />}
        cap={0.2}
      />
      <Facts>
        <li>
          <MapPin size={20} />
          <a href="#rink">Iceplex Rink 2</a>
        </li>
        <li>
          <Shirt size={20} />
          Dark jersey
        </li>
      </Facts>
      <Foot>
        <Answer />
      </Foot>
    </Block>
  ),
  line: (done) => (
    <Block
      key="line"
      id="line"
      paint="snow"
      shut={{ sign: <Users />, name: "Line 2, left wing", fact: "Lineup" }}
    >
      <Poster lines={["Line 2"]} />
      <Foot>
        <Main onClick={() => done()}>Done</Main>
      </Foot>
    </Block>
  ),
  prep: (done) => (
    <Block
      key="prep"
      id="prep"
      paint={teams.north}
      shut={{ sign: crests.north, name: "Northshore", fact: "Last three" }}
    >
      <Poster lines={["Northshore"]} />
      <Foot>
        <Main onClick={() => done()}>Done</Main>
      </Foot>
    </Block>
  ),
  recap: (done) => (
    <Block
      key="recap"
      id="recap"
      paint="steel"
      shut={{ sign: <Users />, name: "Beat Wolves 4–2", art: rink }}
    >
      <Poster lines={["4–2"]} />
      <Foot>
        <Main onClick={() => done()}>Done</Main>
      </Foot>
    </Block>
  ),
};

export const stacks = { home, gameday, game };
export type StackName = keyof typeof stacks;

export function Sample({ name, only }: { name: StackName; only?: string[] }) {
  const all: Jobs = stacks[name];
  const [left, setLeft] = useState(only ?? Object.keys(all));
  const [open, setOpen] = useState<string | null>(left[0] ?? null);
  const [leaving, setLeaving] = useState<Leaving>("done");
  const done =
    (id: string) =>
    (how: Leaving = "done") => {
      setLeaving(how);
      setLeft((ids) => ids.filter((other) => other !== id));
    };
  return (
    <Stack label="Next" open={open} onOpen={setOpen} leaving={leaving}>
      {left.map((id) => all[id]?.(done(id)))}
    </Stack>
  );
}

/** The open state of an approved page, at the size it has in the shell. */
export function Page({ name }: { name: string }) {
  return (
    <ComponentProvider>
      <div className="parts-pages">
        <main className="parts-pages__stage">
          <h1 className="sr-only">Next</h1>
          <Sample name={name as StackName} />
        </main>
      </div>
    </ComponentProvider>
  );
}

/** A stack in a box of its own, as high as a phone and without a header. */
export const Framed = ({
  children,
  tall = "640px",
}: {
  children: ReactNode;
  tall?: string;
}) => (
  <div
    className="parts-pages__frame"
    style={{ "--screen": tall } as CSSProperties}
  >
    {children}
  </div>
);
const framed = (name: StackName) => () => (
  <Framed tall="784px">
    <Sample name={name} />
  </Framed>
);
export const states = {
  "Tonight and three more": framed("home"),
  "Trouble first": framed("gameday"),
  "A game": framed("game"),
};
