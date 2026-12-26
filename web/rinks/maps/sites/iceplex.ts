import { pin, type Survey } from "../model";
import { iceplexRooms } from "../rooms";

const eastLobby: [string, string] = [
  "East lobby · Level 1",
  "Look for Guest Services beside the elevator.",
];
const pastGuestServices: [string, string] = [
  "Past Guest Services",
  "Follow the lobby corridor past the restrooms toward Starbucks Rink.",
];
const rink1: [string, string] = [
  "Rink 1",
  "Use the rink doors inside. Entrance B is for special events.",
];
const westEntrance: [string, string] = [
  "West boardwalk · Level 2",
  "Enter beside the Medical Pavilion.",
];
const downstairs: [string, string] = [
  "Down to the lobby",
  "Walk between Starbucks and the Team Store. Take the elevator or stairs to Level 1.",
];
const smartsheet: [string, string] = [
  "Smartsheet",
  "Enter from the lobby on the Guest Services side of the locker rooms.",
];
const vmfh: [string, string] = [
  "VMFH",
  "Take the lobby doors on the park side of the locker rooms. Look for Virginia Mason Franciscan Health.",
];
const lobbyCounter: [string, string] = [
  "Lobby counter",
  "Find the counter beside the elevator, near Rink 2.",
];
const byGuestServices: [string, string] = [
  "By Guest Services",
  "Follow the corridor past the counter toward Rink 1.",
];
const lobby: [string, string] = [
  "East lobby",
  "Look for vertical wood fins and bike racks along 4th Ave NE.",
];
const outsideTheRinkDoors: [string, string] = [
  "Outside the rink doors",
  "Find your team on the screens. Ask Guest Services if your game isn’t listed.",
];
const betweenRinks2And3: [string, string] = [
  "Between Rinks 2 and 3",
  "Look for the multipurpose room at the lobby end of the locker room block.",
];
const eastEntrance: [string, string] = [
  "East entrance C",
  "Enter the lobby by Guest Services.",
];
const upstairs: [string, string] = [
  "Up to Level 2",
  "Take the elevator beside the desk or use the stairs.",
];
const westDoors: [string, string] = [
  "West entrance D",
  "Start on the boardwalk by the Medical Pavilion.",
];
const westBoardwalk: [string, string] = [
  "West boardwalk",
  "Walk between the Team Store and Starbucks toward the west doors.",
];
const barGrill: [string, string] = [
  "32 Bar & Grill",
  "Use the restaurant doors on the west boardwalk at the Rink 1 and 2 end.",
];
const medicalPavilion: [string, string] = [
  "Medical Pavilion",
  "Use the marked entrance on the boardwalk beside the Iceplex’s west doors.",
];
const rink1Seating: [string, string] = [
  "Rink 1 seating",
  "Follow the signs for Starbucks Rink seating between Rinks 1 and 2. Ask Guest Services about event access.",
];
const anchorRoom: [string, string] = [
  "Anchor Room",
  "Follow the west side past the restaurant toward the office end of the building.",
];
const captainsRoom: [string, string] = [
  "Captain’s Room",
  "Go to 32 Bar & Grill on the west boardwalk. Ask the host for the private dining room.",
];
export const iceplex: Survey = {
  doors: ["main", "west"],
  photo: "iceplex.webp",
  alt: "The wood fins and glass of the east entrance at the Iceplex.",
  landmark: "Look for the vertical wood fins at 4th Ave NE.",
  evidence:
    "The 2023 plan shows rooms 1–14. Ask Guest Services for other rooms, including 17 and 18.",
  rooms:
    "The room numbers run from the east lobby toward the west end. Odd numbers face Rink 2. Even numbers face Rink 3.",
  floor: {
    wide: {
      width: 908,
      height: 604,
      pins: [
        pin("l1", "room", 566, 234, 49, 42, "1"),
        pin("l2", "room", 618, 234, 49, 42, "2"),
        pin("l3", "room", 566, 280, 49, 42, "3"),
        pin("l4", "room", 618, 280, 49, 42, "4"),
        pin("l5", "room", 566, 326, 49, 42, "5"),
        pin("l6", "room", 618, 326, 49, 42, "6"),
        pin("l7", "room", 566, 387, 49, 42, "7"),
        pin("l8", "room", 618, 387, 49, 42, "8"),
        pin("l9", "room", 566, 433, 49, 42, "9"),
        pin("l10", "room", 618, 433, 49, 42, "10"),
        pin("l11", "room", 566, 494, 49, 42, "11"),
        pin("l12", "room", 618, 494, 49, 42, "12"),
        pin("l13", "room", 566, 538, 49, 39, "13"),
        pin("l14", "room", 618, 538, 49, 39, "14"),
        pin("main", "door", 584, 35, 179, 46, "C East entrance"),
        pin("wc1", "service", 304, 99, 106, 47, "Restrooms", "Toilet"),
        pin("desk", "service", 426, 98, 132, 48, "Guest Services", "Info"),
        pin("lift", "token", 526, 100, 46, 46, "", "ArrowUpDown"),
        pin("hall", "hall", 592, 185, 103, 44, ""),
        pin(
          "roomArea",
          "token",
          504,
          182,
          43,
          46,
          "",
          "Tv",
          "Room screen outside Rink 2",
        ),
        pin(
          "roomArea",
          "token",
          675,
          182,
          43,
          46,
          "",
          "Tv",
          "Room screen outside Rink 3",
        ),
        pin("r1", "rink", 146, 362, 163, 380, "1 Starbucks"),
        pin("r2", "rink", 385, 362, 163, 380, "2 Smartsheet"),
        pin("r3", "rink", 779, 362, 163, 380, "3 VMFH"),
      ],
      image: "iceplex-floor.svg",
    },
    narrow: {
      width: 604,
      height: 908,
      pins: [
        pin("l1", "room", 370, 566, 42, 49, "1"),
        pin("l2", "room", 370, 618, 42, 49, "2"),
        pin("l3", "room", 324, 566, 42, 49, "3"),
        pin("l4", "room", 324, 618, 42, 49, "4"),
        pin("l5", "room", 278, 566, 42, 49, "5"),
        pin("l6", "room", 278, 618, 42, 49, "6"),
        pin("l7", "room", 217, 566, 42, 49, "7"),
        pin("l8", "room", 217, 618, 42, 49, "8"),
        pin("l9", "room", 171, 566, 42, 49, "9"),
        pin("l10", "room", 171, 618, 42, 49, "10"),
        pin("l11", "room", 110, 566, 42, 49, "11"),
        pin("l12", "room", 110, 618, 42, 49, "12"),
        pin("l13", "room", 66, 566, 39, 49, "13"),
        pin("l14", "room", 66, 618, 39, 49, "14"),
        pin("main", "door", 569, 584, 46, 179, "C East"),
        pin("wc1", "token", 504, 313, 46, 46, "", "Toilet"),
        pin("desk", "service", 507, 423, 51, 116, "Desk", "Info"),
        pin("lift", "token", 503, 526, 46, 46, "", "ArrowUpDown"),
        pin("hall", "hall", 419, 592, 44, 103, "", "Users"),
        pin(
          "roomArea",
          "token",
          422,
          504,
          46,
          43,
          "",
          "Tv",
          "Room screen outside Rink 2",
        ),
        pin(
          "roomArea",
          "token",
          422,
          675,
          46,
          43,
          "",
          "Tv",
          "Room screen outside Rink 3",
        ),
        pin("r1", "rink", 242, 146, 380, 163, "1 Starbucks"),
        pin("r2", "rink", 242, 385, 380, 163, "2 Smartsheet"),
        pin("r3", "rink", 242, 779, 380, 163, "3 VMFH"),
      ],
      image: "iceplex-floor-portrait.svg",
      transform: "translate(604 0) rotate(90)",
    },
  },
  upper: {
    wide: {
      width: 908,
      height: 604,
      pins: [
        pin("lift", "token", 552, 100, 46, 46, "", "ArrowUpDown"),
        pin("coffee", "service", 493, 247, 82, 150, "Starbucks", "Coffee"),
        pin("shop", "service", 631, 247, 84, 150, "Team Store", "ShoppingBag"),
        pin("wc2", "token", 631, 363, 46, 46, "", "Toilet"),
        pin("atm", "service", 497, 397, 73, 72, "ATM", "CreditCard"),
        pin(
          "grill",
          "service",
          383,
          563,
          224,
          60,
          "32 Bar & Grill",
          "Utensils",
        ),
        pin("anchor", "service", 85, 563, 115, 60, "Anchor Room", "Users"),
        pin("captain", "service", 202, 563, 112, 60, "Captain’s Room", "Users"),
        pin(
          "pavilion",
          "service",
          775,
          563,
          212,
          60,
          "Medical Pavilion",
          "Building2",
        ),
        pin("west", "door", 578, 566, 140, 50, "D West"),
        pin("bleachers", "token", 257, 342, 43, 104, "", "Armchair"),
      ],
      image: "iceplex-upper.svg",
    },
    narrow: {
      width: 604,
      height: 908,
      pins: [
        pin("lift", "token", 504, 552, 46, 46, "", "ArrowUpDown"),
        pin("coffee", "service", 357, 493, 150, 82, "Starbucks", "Coffee"),
        pin("shop", "service", 357, 631, 150, 84, "Team Store", "ShoppingBag"),
        pin("wc2", "token", 241, 631, 46, 46, "", "Toilet"),
        pin("atm", "service", 207, 497, 72, 73, "ATM", "CreditCard"),
        pin(
          "grill",
          "service",
          89,
          383,
          151,
          224,
          "32 Bar & Grill",
          "Utensils",
        ),
        pin("anchor", "service", 89, 85, 151, 115, "Anchor", "Users"),
        pin("captain", "service", 89, 202, 151, 112, "Captain’s", "Users"),
        pin(
          "pavilion",
          "service",
          89,
          775,
          151,
          212,
          "Medical Pavilion",
          "Building2",
        ),
        pin("west", "door", 38, 578, 50, 140, "D West"),
        pin("bleachers", "token", 262, 257, 104, 43, "", "Armchair"),
      ],
      image: "iceplex-upper-portrait.svg",
      transform: "translate(604 0) rotate(90)",
    },
  },
  campus: {
    wide: {
      width: 908,
      height: 604,
      pins: [
        pin("@1", "parking", 219, 140, 99, 69, "Lot 1"),
        pin("@2", "parking", 352, 145, 107, 85, "Lot 2"),
        pin("@3", "parking", 575, 139, 113, 76, "Lot 3"),
        pin("@9", "parking", 231, 298, 134, 103, "Lot 9 Top only"),
        pin("@east", "parking", 735, 210, 129, 91, "East lot"),
        pin("@drop", "parking", 751, 317, 145, 70, "Drop-off"),
        pin("@bike", "station", 683, 388, 76, 60, "", "Bike"),
        pin(
          "@rail",
          "station",
          181,
          462,
          209,
          76,
          "Northgate Exit A",
          "TrainFront",
        ),
        pin("@bus", "station", 223, 566, 187, 57, "Metro", "BusFront"),
        pin("main", "gate", 636, 319, 53, 55, "C"),
        pin("west", "gate", 457, 319, 53, 55, "D"),
      ],
      image: "iceplex-campus.svg",
    },
    narrow: {
      width: 665,
      height: 714,
      pins: [
        pin("@1", "parking", 160.39, 165.5, 72.51, 81.57, "Lot 1"),
        pin("@2", "parking", 257.8, 171.41, 78.36, 100.48, "Lot 2"),
        pin("@3", "parking", 421.12, 164.31, 82.76, 89.84, "Lot 3"),
        pin("@9", "parking", 169.18, 352.27, 98.14, 121.76, "Lot 9 Top only"),
        pin("@east", "parking", 538.3, 248.25, 94.48, 107.57, "East lot"),
        pin("@drop", "parking", 550.02, 374.73, 106.19, 82.75, "Drop-off"),
        pin("@bike", "station", 500.21, 458.66, 55.66, 70.93, "", "Bike"),
        pin(
          "@rail",
          "station",
          132.56,
          546.14,
          153.07,
          89.84,
          "Northgate Exit A",
          "TrainFront",
        ),
        pin(
          "@bus",
          "station",
          163.32,
          669.08,
          136.95,
          67.38,
          "Metro",
          "BusFront",
        ),
        pin("main", "gate", 465.79, 377.1, 38.82, 65.02, "C"),
        pin("west", "gate", 334.7, 377.1, 38.82, 65.02, "D"),
      ],
      image: "iceplex-campus-portrait.svg",
      transform: "scale(0.73238 1.18212)",
    },
  },
  places: {
    ...iceplexRooms(),
    r1: {
      name: "Rink 1",
      hint: "Starbucks",
      terms:
        "starbucks ice hockey kraken practice viewing bleacher seats rink1",
      way: {
        steps: [eastLobby, pastGuestServices, rink1],
        tips: [
          "Wheelchair viewing beside the bleachers.",
          "NHL size · 200 × 85 ft",
        ],
        path: "M582 61V136H241V160",
      },
      alternate: {
        steps: [westEntrance, downstairs, pastGuestServices, rink1],
        tips: [
          "Wheelchair viewing beside the bleachers.",
          "NHL size · 200 × 85 ft",
        ],
        path: "M526 120V136H241V160",
        transfer: "M567 534H561V128H551",
      },
    },
    r2: {
      name: "Rink 2",
      hint: "Smartsheet",
      terms: "smartsheet ice sled hockey rink2",
      way: {
        steps: [eastLobby, smartsheet],
        tips: ["Clear bench panels for sled hockey.", "NHL size · 200 × 85 ft"],
        path: "M582 61V133H504V211",
      },
      alternate: {
        steps: [westEntrance, downstairs, smartsheet],
        tips: ["Clear bench panels for sled hockey.", "NHL size · 200 × 85 ft"],
        path: "M526 120V133H504V211",
        transfer: "M567 534H561V128H551",
      },
    },
    r3: {
      name: "Rink 3",
      hint: "Virginia Mason Franciscan Health",
      terms: "vmfh ice rink3",
      way: {
        steps: [eastLobby, vmfh],
        tips: ["NHL size · 200 × 85 ft"],
        path: "M582 61V133H681V211",
      },
      alternate: {
        steps: [westEntrance, downstairs, vmfh],
        tips: ["NHL size · 200 × 85 ft"],
        path: "M526 120V133H681V211",
        transfer: "M567 534H561V128H551",
      },
    },
    desk: {
      name: "Guest Services",
      hint: "Main lobby",
      terms:
        "skate rentals sharpening concessions food first aid lost found gear loaner sensory help desk assignment monitor",
      way: {
        steps: [eastLobby, lobbyCounter],
        tips: [
          "Check-in help, skate rentals, sharpening, concessions, first aid and lost items.",
        ],
        path: "M582 61V136H425V117",
      },
      alternate: {
        steps: [westEntrance, downstairs, lobbyCounter],
        tips: [
          "Check-in help, skate rentals, sharpening, concessions, first aid and lost items.",
        ],
        path: "M526 120V136H425V117",
        transfer: "M567 534H561V128H551",
      },
    },
    lift: {
      name: "Elevator",
      hint: "By Guest Services",
      terms: "accessible wheelchair stairs lift",
      way: {
        steps: [
          ["East entrance C", "Enter on Level 1."],
          ["By Guest Services", "Find the elevator beside the lobby counter."],
        ],
        tips: [
          "The elevator connects the locker room level with the west entrance and shops.",
        ],
        path: "M582 61V80H526V105",
        transfer: [551, 128],
      },
      alternate: {
        steps: [
          ["West entrance D", "Enter on Level 2 beside the Medical Pavilion."],
          [
            "Across the concourse",
            "Walk between Starbucks and the Team Store to the elevator.",
          ],
          [
            "Level 1",
            "Go down one level for Guest Services and the locker rooms.",
          ],
        ],
        tips: [
          "The elevator connects the locker room level with the west entrance and shops.",
        ],
        path: [526, 117],
        transfer: "M567 534H561V128H551",
      },
    },
    wc1: {
      name: "Restrooms",
      hint: "By Rink 2 · All-gender option",
      terms: "bathroom toilet washroom family all gender neutral accessible",
      way: {
        steps: [eastLobby, byGuestServices],
        tips: ["An all-gender restroom is marked here."],
        path: "M582 61V136H313V117",
      },
      alternate: {
        steps: [westEntrance, downstairs, byGuestServices],
        tips: ["An all-gender restroom is marked here."],
        path: "M526 120V136H313V117",
        transfer: "M567 534H561V128H551",
      },
    },
    main: {
      name: "East entrance C",
      hint: "Main lobby",
      terms: "bike racks arrival drop off",
      way: {
        steps: [lobby],
        tips: ["Drop-off spaces have a 30-minute limit."],
      },
      alternate: {
        steps: [westEntrance, downstairs, lobby],
        tips: ["Drop-off spaces have a 30-minute limit."],
        path: "M526 120V76H582V56",
        transfer: "M567 534H561V128H551",
      },
    },
    roomArea: {
      name: "Room screens",
      hint: "Outside Rinks 2 and 3",
      terms: "changing room locker assignment board screens shower tv",
      way: {
        steps: [
          ["East lobby · Level 1", "Head toward Rinks 2 and 3."],
          outsideTheRinkDoors,
        ],
        tips: [
          "Odd numbers face Rink 2. Even numbers face Rink 3 on the 2023 plan.",
        ],
        path: "M582 61V133H504V160 M582 133H675V160",
      },
      alternate: {
        steps: [westEntrance, downstairs, outsideTheRinkDoors],
        tips: [
          "Odd numbers face Rink 2. Even numbers face Rink 3 on the 2023 plan.",
        ],
        path: "M526 120V133H504V160 M526 133H675V160",
        transfer: "M567 534H561V128H551",
      },
    },
    hall: {
      name: "Multipurpose room",
      hint: "Between Rinks 2 and 3",
      terms: "mpr",
      way: {
        steps: [eastLobby, betweenRinks2And3],
        path: "M582 61V134H591V159",
      },
      alternate: {
        steps: [westEntrance, downstairs, betweenRinks2And3],
        path: "M526 120V134H591V159",
        transfer: "M567 534H561V128H551",
      },
    },
    west: {
      name: "West entrance D",
      hint: "Boardwalk",
      terms: "light rail parking garage access",
      upstairs: true,
      way: {
        steps: [
          eastEntrance,
          upstairs,
          [
            "West boardwalk",
            "Walk between the Team Store and Starbucks to the boardwalk.",
          ],
        ],
        tips: ["32 Bar & Grill has separate boardwalk doors after rink hours."],
        path: "M551 128H561V562H567",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [
          [
            "West boardwalk",
            "Use the glass doors beside the Medical Pavilion.",
          ],
        ],
        tips: ["32 Bar & Grill has separate boardwalk doors after rink hours."],
      },
    },
    coffee: {
      name: "Starbucks",
      hint: "Across from the Team Store",
      terms: "cafe coffee snacks community store drinks",
      upstairs: true,
      way: {
        steps: [
          eastEntrance,
          upstairs,
          [
            "Starbucks",
            "Head toward the west doors. Starbucks is on your right, across from the Team Store.",
          ],
        ],
        tips: ["Daily 6:30\u00a0AM–8:00\u00a0PM"],
        path: "M551 128H561V247H537",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [
          westDoors,
          [
            "Starbucks",
            "Head toward the lobby. Starbucks is on your left, across from the Team Store.",
          ],
        ],
        tips: ["Daily 6:30\u00a0AM–8:00\u00a0PM"],
        path: "M567 534H561V247H537",
      },
    },
    shop: {
      name: "Kraken Team Store",
      hint: "Across from Starbucks",
      terms: "merchandise retail shopping jerseys",
      upstairs: true,
      way: {
        steps: [
          eastEntrance,
          upstairs,
          [
            "Kraken Team Store",
            "Head toward the west doors. The store is on your left, across from Starbucks.",
          ],
        ],
        tips: [
          "Mon–Sat 9:30\u00a0AM–8:00\u00a0PM · Sun 10:00\u00a0AM–6:00\u00a0PM",
        ],
        path: "M551 128H561V247H584",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [
          westDoors,
          [
            "Kraken Team Store",
            "Head toward the lobby. The store is on your right, across from Starbucks.",
          ],
        ],
        tips: [
          "Mon–Sat 9:30\u00a0AM–8:00\u00a0PM · Sun 10:00\u00a0AM–6:00\u00a0PM",
        ],
        path: "M567 534H561V247H584",
      },
    },
    grill: {
      name: "32 Bar & Grill",
      hint: "West boardwalk",
      terms: "dinner drinks beer food restaurant dining menu bar 32",
      upstairs: true,
      way: {
        steps: [eastEntrance, upstairs, westBoardwalk, barGrill],
        tips: ["Usually 11:00\u00a0AM–12:30\u00a0AM. Closing varies."],
        path: "M551 128H561V523H370V552",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [westDoors, barGrill],
        tips: ["Usually 11:00\u00a0AM–12:30\u00a0AM. Closing varies."],
        path: "M567 534H561V523H370V552",
      },
    },
    wc2: {
      name: "Upstairs restrooms",
      hint: "Past the Team Store from the lobby",
      terms: "bathroom toilet washroom",
      upstairs: true,
      way: {
        steps: [
          eastEntrance,
          upstairs,
          [
            "Upstairs restrooms",
            "Continue past the Team Store toward the west doors.",
          ],
        ],
        path: "M551 128H561V360H584",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [
          westDoors,
          [
            "Upstairs restrooms",
            "Head toward the lobby. The restrooms are before the Team Store.",
          ],
        ],
        path: "M567 534H561V360H584",
      },
    },
    atm: {
      name: "ATM",
      hint: "Near the west entrance",
      terms: "wafd bank cash",
      upstairs: true,
      way: {
        steps: [
          eastEntrance,
          upstairs,
          [
            "ATM",
            "Follow the concourse toward the west doors. Look on the Rink 2 side.",
          ],
        ],
        path: "M551 128H561V397H537",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [
          westDoors,
          ["ATM", "Look on the Rink 2 side near the west doors."],
        ],
        path: "M567 534H561V397H537",
      },
    },
    pavilion: {
      name: "Medical Pavilion",
      hint: "West boardwalk",
      terms: "virginia mason franciscan health vmfh sports medicine clinic",
      upstairs: true,
      way: {
        steps: [eastEntrance, upstairs, westBoardwalk, medicalPavilion],
        tips: ["For rink first aid, contact Guest Services on Level 1."],
        path: "M551 128H561V524H567V582H772V564",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [westDoors, medicalPavilion],
        tips: ["For rink first aid, contact Guest Services on Level 1."],
        path: "M567 534H561V524H567V582H772V564",
      },
    },
    bleachers: {
      name: "Rink 1 seating",
      hint: "Starbucks bleachers",
      terms: "viewing spectator accessible wheelchair seats",
      upstairs: true,
      way: {
        steps: [eastEntrance, upstairs, westBoardwalk, rink1Seating],
        tips: ["Wheelchair viewing along the bleachers."],
        path: "M551 128H561V523H257V381",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [westDoors, rink1Seating],
        tips: ["Wheelchair viewing along the bleachers."],
        path: "M567 534H561V523H257V381",
      },
    },
    anchor: {
      name: "Anchor Room",
      hint: "West side",
      terms: "meeting event room",
      upstairs: true,
      way: {
        steps: [eastEntrance, upstairs, westBoardwalk, anchorRoom],
        path: "M551 128H561V523H76V552",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [westDoors, anchorRoom],
        path: "M567 534H561V523H76V552",
      },
    },
    captain: {
      name: "Captain’s Room",
      hint: "At 32 Bar & Grill",
      terms: "dining private event room",
      upstairs: true,
      way: {
        steps: [eastEntrance, upstairs, westBoardwalk, captainsRoom],
        tips: ["Usually 11:00\u00a0AM–12:30\u00a0AM. Closing varies."],
        path: "M551 128H561V523H205V552",
        transfer: "M582 61V80H526V105",
      },
      alternate: {
        steps: [westDoors, captainsRoom],
        tips: ["Usually 11:00\u00a0AM–12:30\u00a0AM. Closing varies."],
        path: "M567 534H561V523H205V552",
      },
    },
  },
  trips: {
    1: {
      name: "Lot 1",
      hint: "West",
      entrance: "west",
      path: "M218 182L218 233L303 233L303 374L457 374L457 319",
    },
    2: {
      name: "Lot 2",
      hint: "North",
      entrance: "main",
      path: "M352 183L352 211L637 211L656 250L656 319L636 319",
    },
    3: {
      name: "Lot 3",
      hint: "North · Accessible spaces",
      entrance: "main",
      path: "M577 177L577 209L636 209L656 254L656 319L636 319",
    },
    9: {
      name: "Lot 9",
      hint: "Top level · Accessible spaces",
      entrance: "west",
      path: "M265 329L265 384L457 384L457 319",
    },
    east: {
      name: "East lot",
      hint: "Off 5th Ave NE",
      entrance: "main",
      path: "M729 257L729 295L680 295L658 319L636 319",
    },
    drop: {
      name: "Drop-off",
      hint: "30 minutes on 4th Ave NE",
      entrance: "main",
      path: "M702 321L636 319",
    },
    rail: {
      name: "Northgate Station",
      hint: "Link 1 and 2 · Exit A",
      entrance: "west",
      path: "M144 467L148 405L298 405L457 405L457 319",
    },
    bus: {
      name: "Metro buses",
      hint: "Northgate Transit Center",
      entrance: "west",
      path: "M176 563L181 532L181 500L154 500L154 403L457 403L457 319",
    },
    bike: {
      name: "Bike racks",
      hint: "At the east entrance",
      entrance: "main",
      path: "M683 366L651 366L636 319",
    },
  },
};
