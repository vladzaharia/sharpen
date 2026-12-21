import { pin, type Survey } from "../model";

const corner: [string, string] = [
  "Glass corner",
  "Face the glass corner under 6015. Pass the column and use the right-hand doors marked Entrance. The left pair is the exit.",
];
const lobbyTv: [string, string] = [
  "Lobby TV",
  "Check the screens in the lobby. Ask staff if your team is missing.",
];
export const kentValley: Survey = {
  doors: ["main"],
  photo: "kent-valley.svg",
  alt: "Glass corner with the exit on the left and the entrance to the right of the column.",
  landmark:
    "Face the glass corner under 6015. Pass the column and use the right-hand doors marked Entrance. The left pair is the exit.",
  evidence:
    "The rink reports 12 locker rooms. Images show the lobby, stairs and viewing side. The July 2026 Stick & Puck instructions identify the lobby TV. No public plan locates the numbered doors.",
  rooms:
    "Check the lobby TV and confirm the player hallway with staff. The number on a club or spectator sign may have nothing to do with your room.",
  floor: {
    wide: {
      width: 908,
      height: 604,
      pins: [
        pin("r1", "rink", 544, 289, 492, 213, "Kent Valley NHL"),
        pin("main", "door", 113, 91, 157, 52, "Entrance", "DoorOpen"),
        pin("desk", "service", 212, 261, 151, 52, "Lobby TV", "Info"),
        pin("seats", "service", 470, 121, 158, 52, "Bleachers", "Armchair"),
        pin("wc", "service", 700, 121, 170, 52, "Restrooms", "Toilet"),
        pin("score", "token", 823, 292, 54, 52, "", "Tv"),
        pin("cafe", "service", 207, 463, 110, 52, "Café", "Utensils"),
      ],
      image: "kent-valley-floor.svg",
    },
    narrow: {
      width: 604,
      height: 908,
      pins: [
        pin("r1", "rink", 315, 544, 213, 492, "Kent Valley NHL"),
        pin("main", "door", 504, 120, 126, 57, "6015", "DoorOpen"),
        pin("desk", "service", 343, 212, 90, 57, "TV", "Info"),
        pin("seats", "service", 495, 470, 114, 57, "Seats", "Armchair"),
        pin("wc", "token", 483, 700, 54, 57, "", "Toilet"),
        pin("score", "token", 312, 823, 54, 57, "", "Tv"),
        pin("cafe", "service", 141, 207, 110, 57, "Café", "Utensils"),
      ],
      image: "kent-valley-floor-portrait.svg",
      transform: "translate(604 0) rotate(90)",
    },
  },
  upper: {
    wide: {
      width: 908,
      height: 604,
      pins: [
        pin("main", "callout", 376.96, 355.17, 0, 0, "Entrance", "DoorOpen"),
        pin(
          "@lot",
          "callout",
          306.83,
          114.65,
          0,
          0,
          "Parking",
          "SquareParking",
        ),
      ],
      image: "kent-valley-upper.svg",
    },
    narrow: {
      width: 604,
      height: 661,
      pins: [
        pin("main", "callout", 225.41, 383.86, 0, 0, "Entrance", "DoorOpen"),
        pin(
          "@lot",
          "callout",
          155.49,
          143.49,
          0,
          0,
          "Parking",
          "SquareParking",
        ),
      ],
      image: "kent-valley-upper-portrait.svg",
    },
  },
  places: {
    main: {
      name: "Corner entrance",
      hint: "Glass corner",
      terms: "entrance lobby door enter parking arrival",
      way: {
        steps: [
          corner,
          [
            "Inside the lobby",
            "Look for the room display before heading to the ice.",
          ],
        ],
        path: [149, 151],
      },
    },
    desk: {
      name: "Lobby TV",
      hint: "At check-in",
      terms: "registration staff help lobby check in lost items rental keys",
      way: {
        steps: [corner, lobbyTv],
        path: "M149 151V207H211V225",
      },
    },
    roomArea: {
      name: "Room assignments",
      hint: "Check at the rink",
      terms:
        "screens display assignment board tv lockers locker rooms changing",
      way: {
        steps: [corner, lobbyTv],
        path: "M149 151V207H211V225",
      },
    },
    seats: {
      name: "Bleachers",
      hint: "Along the north side",
      terms: "fans spectator seating viewing upstairs stairs",
      way: {
        steps: [
          corner,
          [
            "Teal stairs",
            "Follow the spectator route up to the bleachers beside the long north wall.",
          ],
        ],
        path: [249, 168],
      },
    },
    score: {
      name: "Scoreboard",
      hint: "East end between the flags",
      terms: "scoreboard flags",
      way: {
        steps: [
          corner,
          [
            "Flag end",
            "Look down the ice from the lobby. The scoreboard sits between the two flags at the far end.",
          ],
        ],
        path: [811, 235],
      },
    },
    cafe: {
      name: "On the Edge Café",
      hint: "Ballfield end",
      terms: "coffee food cafe viewing dining grills restrooms",
      way: {
        steps: [
          corner,
          [
            "On the Edge Café",
            "Look toward the ballfields at the west end of the ice. Confirm hours and private events before heading over.",
          ],
        ],
        path: [207, 414],
      },
    },
    wc: {
      name: "Public restrooms",
      hint: "Above the bleachers",
      terms: "toilet bathroom upstairs hall",
      way: {
        steps: [
          corner,
          [
            "Public restrooms",
            "Restrooms are above the bleachers and at the café. Ask for the step-free option.",
          ],
        ],
        path: [249, 168],
      },
    },
    r1: {
      name: "Kent Valley",
      hint: "One NHL sheet",
      terms: "sheet rink ice hockey 1",
      way: {
        steps: [
          corner,
          [
            "Kent Valley ice",
            "The single sheet extends east from the windowed lobby. Ask for the player hallway to reach the ice.",
          ],
        ],
        path: [285, 328],
      },
    },
  },
  trips: {
    lot: {
      name: "West lot",
      hint: "Front row by the glass corner",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              508.15,
              403.09,
              0,
              0,
              "Glass corner",
              "DoorOpen",
              undefined,
              [427.15, 319.09],
            ),
            pin(
              "@lot",
              "callout",
              325.89,
              206.47,
              0,
              0,
              "Parking",
              "SquareParking",
              undefined,
              [375.89, 282.47],
            ),
          ],
          streets: {
            base: "kent-valley-streets.svg",
            center: [532.11, 363.02],
            scale: 2.44086,
            outline: "M-43 -20L43 -22V30H-43Z",
            names: [
              [510.14, 157.99, 0, "W James St"],
              [815.25, 387.43, 90, "62nd Way S"],
            ],
          },
          path: "M376 282L381 312L410 319L427 319",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              361.29,
              474.32,
              0,
              0,
              "Glass corner",
              "DoorOpen",
              undefined,
              [280.29, 390.32],
            ),
            pin(
              "@lot",
              "callout",
              188.84,
              284.71,
              0,
              0,
              "Parking",
              "SquareParking",
              undefined,
              [238.84, 360.71],
            ),
          ],
          streets: {
            base: "kent-valley-streets.svg",
            center: [365.16, 425.85],
            scale: 1.97386,
            outline: "M-43 -20L43 -22V30H-43Z",
            names: [[347.4, 260.04, 0, "W James St"]],
          },
          path: "M239 361L243 384L266 390L280 390",
        },
      },
    },
    bus: {
      name: "Metro 164",
      hint: "Lakeside Blvd W at Lakeside Blvd E",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              619.47,
              498.62,
              0,
              0,
              "Glass corner",
              "DoorOpen",
              undefined,
              [538.47, 414.62],
            ),
            pin(
              "@bus",
              "callout",
              256.35,
              192.83,
              0,
              0,
              "164",
              "BusFront",
              undefined,
              [290.35, 134.83],
            ),
          ],
          streets: {
            base: "kent-valley-streets.svg",
            center: [614.13, 446.29],
            scale: 1.75969,
            outline: "M-43 -20L43 -22V30H-43Z",
            names: [
              [598.29, 298.48, 0, "W James St"],
              [818.26, 463.89, 90, "62nd Way S"],
            ],
          },
          path: "M290 135L347 135L347 281L347 311L461 313L461 385L517 386L523 415L538 415",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              455.48,
              557.14,
              0,
              0,
              "Glass corner",
              "DoorOpen",
              undefined,
              [374.48, 473.14],
            ),
            pin(
              "@bus",
              "callout",
              127.57,
              291.05,
              0,
              0,
              "164",
              "BusFront",
              undefined,
              [161.57, 233.05],
            ),
          ],
          streets: {
            base: "kent-valley-streets.svg",
            center: [439.41, 500.32],
            scale: 1.51,
            outline: "M-43 -20L43 -22V30H-43Z",
            names: [[425.82, 373.48, 0, "W James St"]],
          },
          path: "M162 233L210 233L210 358L210 384L308 386L308 447L356 449L361 473L374 473",
        },
      },
    },
    foot: {
      name: "W James St",
      hint: "Near Lakeside Blvd E",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              508.15,
              403.09,
              0,
              0,
              "Glass corner",
              "DoorOpen",
              undefined,
              [427.15, 319.09],
            ),
            pin(
              "@foot",
              "callout",
              273.75,
              78.31,
              0,
              0,
              "Approach",
              "Footprints",
              undefined,
              [319.75, 165.31],
            ),
          ],
          streets: {
            base: "kent-valley-streets.svg",
            center: [532.11, 363.02],
            scale: 2.44086,
            outline: "M-43 -20L43 -22V30H-43Z",
            names: [
              [510.14, 157.99, 0, "W James St"],
              [815.25, 387.43, 90, "62nd Way S"],
            ],
          },
          path: "M320 165L320 278L398 280L405 319L427 319",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              361.29,
              474.32,
              0,
              0,
              "Glass corner",
              "DoorOpen",
              undefined,
              [280.29, 390.32],
            ),
            pin(
              "@foot",
              "callout",
              147.44,
              178.96,
              0,
              0,
              "Approach",
              "Footprints",
              undefined,
              [193.44, 265.96],
            ),
          ],
          streets: {
            base: "kent-valley-streets.svg",
            center: [365.16, 425.85],
            scale: 1.97386,
            outline: "M-43 -20L43 -22V30H-43Z",
            names: [[347.4, 260.04, 0, "W James St"]],
          },
          path: "M193 266L193 357L257 359L263 390L280 390",
        },
      },
    },
  },
};
