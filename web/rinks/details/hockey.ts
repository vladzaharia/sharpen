import type { RinkGuideId } from "../../../src/core/rink-guides";
import { guidelinesLink, scheduleLink } from "../league";
import {
  call,
  callRink,
  type Detail,
  email,
  everett,
  everettPunch,
  type GuideLink,
  ice,
  kent,
  link,
  lynn,
  olympic,
  type SnoLocation,
  sno,
} from "./guide";

export type Activity = {
  kind: "game" | "drop-in" | "stick-puck" | "youth" | "skate";
  title: string;
  summary: string;
  action: GuideLink;
  details: Detail[];
  bag: readonly string[];
  arrival: string;
};
type Activities = [Activity, ...Activity[]];

const game = [
  "Photo ID",
  "Both numbered jerseys and matching socks",
  "Helmet, gloves and pads",
  "Stick and skates",
  "Water bottle",
];
const dropGear = [
  "Full hockey gear and skates",
  "Light and dark jerseys",
  "Stick and water bottle",
];
const drop = [...dropGear, "Booking confirmation"];
const practiceGear = [
  "Full hockey gear and skates",
  "Stick and pucks",
  "Water bottle",
];
const practice = [...practiceGear, "Session confirmation"];
const youth = [
  "Full gear and skates",
  "Stick and team jersey",
  "Base layers and skate guards",
  "Water bottle",
];
const skate = [
  "Skates or rental payment",
  "Helmet",
  "Warm layers and gloves",
  "Reservation details",
];

const leagueArrival = {
  iceplex:
    "Check the screens outside Rinks 2 and 3. Guest Services can help with a missing room.",
  olympicview:
    "Confirm your room with arena staff. This Olympic-size sheet is wider than an NHL rink.",
  lynnwood:
    "Ask the front desk about room access, especially after office hours.",
  everett:
    "Use the Community Ice Rink entrance on Broadway. Check your team’s room with the skate counter.",
  angel:
    "Confirm the player door with your Captain before unloading. The Oakes lobby is the public arena entrance.",
  "kent-valley":
    "Look for your team on the lobby TV. Ask staff which hallway leads to your room.",
  showare:
    "Confirm the player door and entry time with your Captain. Ask your organizer for your room before heading to the visitor corridor.",
};

function league(id: keyof typeof leagueArrival): Activity {
  const details: Detail[] = [
    [
      "Before you play",
      "Confirm your roster spot with your Captain. Keep your USA Hockey membership and annual Player Pass current. Bring photo ID.",
      link("Player registration", ice.league),
    ],
    [
      "Jerseys and gear",
      "Wear white at home and color away. Bring both numbered jerseys and matching socks. Divisions 8–10 require a full cage.",
      link("2026 league rules", guidelinesLink),
    ],
  ];
  if (id === "iceplex")
    details.push([
      "Player Pass",
      "Check your pass for sharpening and practice benefits before you pay.",
      call("League office", "+12062797773"),
    ]);
  if (id === "everett" || id === "angel")
    details.push([
      "Which entrance?",
      "Both sheets use 2000 Hewitt Ave. Check the sheet on your schedule before choosing an entrance.",
    ]);
  return {
    kind: "game",
    title: "League game",
    summary: "Adult league · 18+",
    action: link("League schedule", scheduleLink),
    details,
    bag: game,
    arrival: leagueArrival[id],
  };
}

function youthHockey(
  club: string,
  website: string,
  policy: string,
  arrival: string,
  changing: string,
): Activity {
  return {
    kind: "youth",
    title: "Youth hockey",
    summary: club,
    action: link("Youth programs", website),
    bag: youth,
    arrival,
    details: [
      [
        "Team access",
        changing,
        link(
          website === sno.youth ? "2024–25 tournament guide" : "Youth guidance",
          policy,
        ),
      ],
      [
        "Changing",
        "Ask your coach about separate changing space. Wait for the team monitor and confirm parent access before entering.",
      ],
    ],
  };
}

const iceBook = link("Find a session", ice.book);
const iceChanges: Detail = [
  "Changes",
  "Prepaid sessions are nonrefundable. Request a transfer or credit at least 24 hours ahead.",
  link("Cancellation policy", ice.refunds),
];
const iceCheck =
  "Register online and sign the waiver before skating. A parent or guardian signs for a child.";

const iceplex: Activities = [
  league("iceplex"),
  {
    kind: "drop-in",
    title: "Drop-in",
    summary: "18+ · No checking",
    action: iceBook,
    bag: drop,
    arrival: iceCheck,
    details: [
      [
        "Skaters and goalies",
        "Choose your position when booking. The rink supplies pucks. December 2026 rates were $21.80 for skaters and $9.06 for goalies, plus tax.",
        link("Drop-in rates", ice.hockey),
      ],
      [
        "Novice drop-in",
        "Novice skater spots are for Division 6 or lower. Check the listing for your position.",
        link("Session bookings", ice.bookings),
      ],
      [
        "Goalie cancellation",
        "Email the Iceplex at least 24 hours ahead to avoid the full fee.",
        email("Email the Iceplex", "krakencommunityiceplex@seattlekraken.com"),
      ],
      iceChanges,
    ],
  },
  {
    kind: "stick-puck",
    title: "Stick and Puck",
    summary: "Individual practice",
    action: iceBook,
    bag: practice,
    arrival: iceCheck,
    details: [
      [
        "On the ice",
        "Work on individual skills. No scrimmages, private lessons or drills.",
        link("Session details", ice.hockey),
      ],
      [
        "Gear",
        "Wear full hockey gear and bring your own pucks. Check your booking for equipment requirements.",
        link("Session bookings", ice.bookings),
      ],
      [
        "Family sessions",
        "Confirm the age cutoff and the fee for an accompanying parent or guardian with Guest Services before booking.",
        callRink("iceplex", "Guest Services"),
      ],
      [
        "Other sessions",
        "Look for separate sessions for women, girls and nonbinary players.",
      ],
      iceChanges,
    ],
  },
  youthHockey(
    "Kraken youth hockey",
    "https://krakenyouthhockey.com/",
    ice.youth,
    "Allow 30 minutes to dress. Check in with your coach and bring a parent or guardian waiver.",
    "Confirm key pickup, room times and supervision with your coach. Bring your own gear unless your program includes it.",
  ),
  {
    kind: "skate",
    title: "Public skating",
    summary: "All ages and levels",
    action: iceBook,
    bag: [...skate, "Waiver for each skater"],
    arrival: iceCheck,
    details: [
      [
        "Admission",
        "Regular admission was $16.29 plus tax in December 2026. Children 3 and under skate free. Check the session for rental prices.",
        link("Public skating", ice.skate),
      ],
      [
        "At the desk",
        "Pick up rental skates at Guest Services. Bring your own helmet. The rink recommends one and has no loaners.",
      ],
      iceChanges,
    ],
  },
];

const snoChanges: Detail = [
  "Changes",
  "Cancel more than 24 hours ahead for DaySmart credit or a returned pass. If the rink cancels, request a refund or credit.",
  link("Reservation policy", `${sno.rink}policies/`),
];
const snoCheck =
  "Check the rink, sheet and time on your DaySmart booking before leaving.";
const snoDoor =
  "Look for your team at the entrance. Ask staff if the room is missing.";

function snoHockey(id: SnoLocation): Activities {
  const rate =
    id === "renton"
      ? "$25 for Large Ice and $20 for Small Ice"
      : "$25 per skater";
  return [
    {
      kind: "game",
      title: "League game",
      summary: "Sno-King Adult Hockey League · 18+",
      action: link("Player handbook", sno.handbook),
      bag: game,
      arrival: snoDoor,
      details: [
        [
          "Before you play",
          "Confirm your roster spot, league registration, yearly waiver and USA Hockey membership.",
        ],
        [
          "Jerseys and gear",
          "Wear a matching jersey with a permanent number, including goalies and substitutes. Wear at least a visor. A full cage is recommended.",
        ],
        [
          "Warm-up",
          "The rink supplies pucks for a five-minute warm-up. Check your jersey number before the roster goes to the scorekeeper.",
        ],
      ],
    },
    {
      kind: "drop-in",
      title: "Drop-in",
      summary: "Reserve in DaySmart",
      action: link("Find a drop-in", `${sno.calendar}?event_type=9`),
      bag: drop,
      arrival: snoCheck,
      details: [
        [
          "Skaters",
          `Choose the right location, sheet and group. December 2026 rates were ${rate}.`,
          link("Drop-in rates", `${sno.rink}program/adult-drop-in-hockey/`),
        ],
        [
          "Goalies",
          "Select the goalie listing before paying. Check the session for availability and pricing.",
        ],
        snoChanges,
      ],
    },
    {
      kind: "stick-puck",
      title: "Stick and Puck",
      summary: "Individual practice · Ages 3+",
      action: link("Find a practice", `${sno.calendar}?event_type=13`),
      bag: practice,
      arrival: snoCheck,
      details: [
        [
          "Practice",
          "Reserve online. No team practices. Single visits were $24 in December 2026. Check multi-visit pass prices before booking.",
          link("Practice rates", `${sno.rink}program/stick-n-puck/`),
        ],
        [
          "Gear",
          "Under 18 requires full gear. Adults and coaches need a hockey helmet, hockey gloves and full-length pants. Full gear is recommended.",
        ],
        snoChanges,
      ],
    },
    youthHockey(
      "Sno-King youth hockey",
      sno.youth,
      "https://ssprodst.blob.core.windows.net/library/80/c5609c6f-f93e-4bcc-8694-8dd78d24c330-07-02-2024-06-02-14-900.pdf#page=3",
      "Check with your coach for your room and access time.",
      "Ask your coach where assignments are posted and who will monitor the locker room. Follow the instructions for your event.",
    ),
    {
      kind: "skate",
      title: "Public skating",
      summary: "Book ahead for themed sessions",
      action: link("Public skate times", `${sno.rink}program/public-skating/`),
      bag: skate,
      arrival: "Bring your reservation and collect rentals at the rink.",
      details: [
        [
          "Admission",
          "For ages 3+, December 2026 rates were $15 online or $18 at the rink. Check holiday times before leaving.",
        ],
        [
          "Rentals",
          id === "snoqualmie"
            ? "Skates and walkers are available."
            : "Skates, walkers and seal skate aids are available.",
        ],
        [
          "Public ice",
          "Leave sticks and pucks off public ice.",
          link("Rink rules", `${sno.rink}policies/`),
        ],
      ],
    },
  ];
}

const junior = youthHockey(
  "Seattle Junior Hockey",
  "https://www.sjha.com/",
  "https://www.sjha.com/page/show/7461294-locker-room-policy",
  "Use the space assigned by your coach. Ask about access before or after office hours.",
  "Keep sticks outside the room. Use skate guards in the lobby.",
);

const olympicview: Activities = [
  league("olympicview"),
  {
    kind: "drop-in",
    title: "Lunch Hockey",
    summary: "Daytime scrimmage",
    action: link("Lunch Hockey signup", olympic.rink),
    bag: drop,
    arrival: "Confirm your room and payment with arena staff before dressing.",
    details: [
      [
        "Before you go",
        "Choose Lunch Hockey on the arena site. Confirm the fee and goalie availability before bringing pads.",
        callRink("olympicview", "Call arena"),
      ],
      [
        "Sharpening",
        "Arrange sharpening in advance. Breakaway Hockey usually opens after lunch on weekdays.",
        link("Shop hours", olympic.shop),
      ],
    ],
  },
  {
    kind: "stick-puck",
    title: "Stick and Puck",
    summary: "Check the Olympicview calendar",
    action: link("Ice schedule", olympic.calendar),
    bag: practice,
    arrival: "Verify the session with arena staff before dressing.",
    details: [
      [
        "Public access",
        "Confirm public access, age limits and gear requirements. For long blocks, ask how much ice time one ticket covers.",
        callRink("olympicview", "Confirm with arena"),
      ],
      [
        "Equipment",
        "Call Breakaway Hockey about rental availability and fitting before you go.",
        call("Call shop", olympic.phone),
      ],
    ],
  },
  junior,
];

const prepay: Detail = [
  "Booking and refunds",
  "Prepay online through FareHarbor. The front desk cannot take payment. Cancel at least 48 hours ahead for a refund.",
  link("Rink policy", lynn.skate),
];
const skills: Detail = [
  "Practice",
  "Work on individual or small-group skills. Save scrimmages for a designated game session.",
];
const lynnCheck = "Have your booking open when you arrive at the front desk.";
const lynnwood: Activities = [
  league("lynnwood"),
  {
    kind: "drop-in",
    title: "Adult hockey",
    summary: "Check eligibility before leaving",
    action: link("Ice schedule", lynn.calendar),
    bag: drop,
    arrival: lynnCheck,
    details: [
      [
        "Your group",
        "Check whether the skate is open to you. Confirm the rate, registration and goalie spots.",
        callRink("lynnwood"),
      ],
      [
        "Admission",
        "Use your group’s instructions. Public skating tickets do not cover adult hockey.",
      ],
    ],
  },
  {
    kind: "stick-puck",
    title: "Stick and Puck",
    summary: "Full gear required",
    action: link("Book practice", lynn.stick),
    bag: practice,
    arrival: lynnCheck,
    details: [
      prepay,
      [
        "Equipment",
        "All players need full hockey gear. Instructors must wear helmets.",
      ],
      skills,
    ],
  },
  junior,
  {
    kind: "skate",
    title: "Public skating",
    summary: "Advance online payment",
    action: link("Book public skating", lynn.skate),
    bag: skate,
    arrival: lynnCheck,
    details: [
      prepay,
      [
        "Rentals",
        "Hockey and figure skates run from toddler sizes to men’s 14. Confirm your size at check-in.",
        link("Rink FAQ", lynn.faq),
      ],
    ],
  },
];

const counter = "Check in and pay at the front desk before taking the ice.";
const everettPractice: Activity = {
  kind: "stick-puck",
  title: "Stick and Puck",
  summary: "Individual practice",
  action: link("Ice calendar", everett.calendar),
  bag: [...practiceGear, "Payment or punch card"],
  arrival: counter,
  details: [
    [
      "Rates",
      `December 2026 prices were $18 for 60 minutes, $22 for 90 and $26 for two hours. ${everettPunch}`,
      link("Rates and equipment", everett.adult),
    ],
    [
      "Gear",
      "Wear full hockey gear through age 18. Adults must wear helmets. Bring full game equipment.",
    ],
    skills,
  ],
};
const everettIce: Activities = [
  league("everett"),
  {
    kind: "drop-in",
    title: "Morning scrimmage",
    summary: "Check the community ice calendar",
    action: link("Ice calendar", everett.calendar),
    bag: [...dropGear, "Payment or punch card"],
    arrival: counter,
    details: [
      [
        "Scrimmage only",
        "Look for a designated morning scrimmage. Regular Stick and Puck is for skills.",
        link("Adult hockey", everett.adult),
      ],
      [
        "At the rink",
        "Bring full game equipment. Confirm the sheet and price before skating.",
      ],
    ],
  },
  { ...everettPractice, arrival: `Use the Broadway entrance. ${counter}` },
  youthHockey(
    "Everett Youth Hockey",
    "https://www.everettyouthhockey.com/",
    "https://cdn4.sportngin.com/attachments/document/9cdb-3264772/EYH_Bear_Book_2026_Revised.pdf#page=45",
    "For club practices, enter up to 30 minutes before your ice time unless arranged otherwise.",
    "Team adults coordinate keys. Leave phones outside the room.",
  ),
  {
    kind: "skate",
    title: "Public skating",
    summary: "Public sessions on community ice",
    action: link("Public skate times", everett.skate),
    bag: skate,
    arrival:
      "Use the Broadway entrance and check in at the community skate counter.",
    details: [
      [
        "Admission",
        "General admission was $13 in December 2026. Check discounts for ages 5 and under, ages 55+ and military with ID.",
      ],
      [
        "Community Access Night",
        "Advance registration covers admission and skate rental. No walk-ins.",
        link(
          "Register for access night",
          `${everett.skate}/community-access-night`,
        ),
      ],
    ],
  },
];

const kentValley: Activities = [
  league("kent-valley"),
  {
    kind: "stick-puck",
    title: "Stick and Puck",
    summary: "All ages · Full gear",
    action: link("Book practice", kent.tickets),
    bag: [...practiceGear, "Receipt with order number"],
    arrival:
      "Bring your receipt or a screenshot with the order number to the pro shop. Check the lobby TV for your room.",
    details: [
      [
        "Practice",
        "Full hockey gear at every age. Tickets are final. Practice cost $21 per player in December 2026.",
        link("Practice rates", kent.hockey),
      ],
      [
        "Private lessons",
        "Pay for ice time and arrange a lesson separately with your instructor.",
      ],
    ],
  },
  youthHockey(
    "Kent Valley Hockey Association",
    "https://www.kentvalleyhockey.com/",
    kent.policy,
    "Check your room and access time with your coach. Wear base layers or a T-shirt and shorts under street clothes.",
    "Parents need team permission to enter the player hallway. Some rooms share showers and toilets.",
  ),
  {
    kind: "skate",
    title: "Public skating",
    summary: "Walk-ins welcome",
    action: link("Book public skating", kent.skateTickets),
    bag: skate,
    arrival: "Pay for rentals and personal storage lockers at the pro shop.",
    details: [
      [
        "Admission",
        "For ages 4+, admission was $18.18 in December 2026, before rentals and any tax. Ages 3 and under skate free with a parent except at black light sessions.",
        link("Public skate rates", kent.skate),
      ],
      [
        "Black light skating",
        "Usually Friday and Saturday nights. Check the holiday schedule.",
      ],
    ],
  },
];

export const activities: Record<RinkGuideId, Activities> = {
  iceplex,
  kirkland: snoHockey("kirkland"),
  renton: snoHockey("renton"),
  snoqualmie: snoHockey("snoqualmie"),
  olympicview,
  lynnwood,
  everett: everettIce,
  angel: [
    league("angel"),
    {
      ...everettPractice,
      details: [
        [
          "Main Rink entrance",
          "Call the community skate counter to confirm the player entrance before you travel. The Oakes doors serve the public lobby. Don’t count on an indoor shortcut.",
          callRink("everett", "Skate counter"),
        ],
        ...everettPractice.details,
      ],
    },
  ],
  "kent-valley": kentValley,
  showare: [league("showare")],
};
