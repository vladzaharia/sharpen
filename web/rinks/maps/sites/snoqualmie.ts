import { pin, type Survey } from "../model";
import { snoqualmieRooms } from "../rooms";

const lobby: [string, string] = [
  "East lobby",
  "Enter below the row of tall windows, on the parking side of the building.",
];
const frontDesk: [string, string] = [
  "Front desk",
  "The desk is between the two approaches to the ice.",
];
const frontDeskFromLobby: [string, string] = [
  "Front desk",
  "The desk stands between the rink approaches.",
];
const sideDoors: [string, string] = [
  "Southeast doors",
  "Pass the stairs and elevator. Continue into the lobby toward the front desk.",
];
const roomAssignments: [string, string] = [
  "Room assignments",
  "Check the screens near the entrance. If the posting is missing, ask at the desk.",
];
const elevateSporting: [string, string] = [
  "Elevate Sporting",
  "Facing the desk, go right along the lobby toward Rink A. The shop is at the far end.",
];
const restrooms: [string, string] = [
  "Restrooms",
  "Facing the ice, go left toward Rink B. The plan shows restrooms beside the event rooms.",
];
const elevator: [string, string] = [
  "Elevator",
  "Look by the stairs at the southeast vestibule on the Rink B side. Confirm access with staff.",
];
const southeastCorner: [string, string] = [
  "Southeast corner",
  "The 2019 plan shows a second entrance by the stairs. Check that it’s open.",
];
const lobbyFromLobby: [string, string] = [
  "East lobby",
  "If closed, use the main glass doors on the east side.",
];
const rinkA: [string, string] = [
  "Rink A",
  "Face the ice from the front desk. Take the right-hand approach with Rink A on your right.",
];
const rinkB: [string, string] = [
  "Rink B",
  "Face the ice from the front desk. Take the left-hand approach with Rink B on your left.",
];
export const snoqualmie: Survey = {
  doors: ["main", "other"],
  photo: "snoqualmie.svg",
  alt: "White and gray lobby facade with wood panels and a canopy at Snoqualmie.",
  landmark:
    "Enter below the row of tall windows, on the parking side of the building.",
  evidence:
    "The 2019 design shows the door numbers. The architect confirms 12 rooms in the completed building. Follow signs and staff if the layout differs.",
  rooms:
    "Face the ice from the front desk. The 2019 plan shows rooms 6 to 1 down the right corridor and 7 to 12 down the left.",
  floor: {
    wide: {
      width: 908,
      height: 604,
      pins: [
        pin("l1", "room", 174, 271, 64, 54, "1"),
        pin("l12", "room", 174, 333, 64, 54, "12"),
        pin("l2", "room", 245, 271, 64, 54, "2"),
        pin("l11", "room", 245, 333, 64, 54, "11"),
        pin("l3", "room", 316, 271, 64, 54, "3"),
        pin("l10", "room", 316, 333, 64, 54, "10"),
        pin("l4", "room", 387, 271, 64, 54, "4"),
        pin("l9", "room", 387, 333, 64, 54, "9"),
        pin("l5", "room", 458, 271, 64, 54, "5"),
        pin("l8", "room", 458, 333, 64, 54, "8"),
        pin("l6", "room", 529, 271, 64, 54, "6"),
        pin("l7", "room", 529, 333, 64, 54, "7"),
        pin("r1", "rink", 365, 116, 483, 174, "Rink A NHL"),
        pin("r2", "rink", 365, 490, 483, 174, "Rink B NHL"),
        pin("shop", "token", 724, 83, 55, 52, "", "ShoppingBag"),
        pin("lift", "token", 749, 389, 50, 52, "", "ArrowUpDown"),
        pin("wc", "token", 701, 451, 56, 52, "", "Toilet"),
        pin("other", "door", 820, 437, 54, 52, "", "DoorOpen"),
        pin("desk", "token", 694, 301, 55, 52, "", "Info"),
        pin("main", "door", 815, 252, 149, 52, "East lobby", "DoorOpen"),
      ],
      image: "snoqualmie-floor.svg",
    },
    narrow: {
      width: 604,
      height: 908,
      pins: [
        pin("l1", "room", 333, 174, 54, 64, "1"),
        pin("l12", "room", 271, 174, 54, 64, "12"),
        pin("l2", "room", 333, 245, 54, 64, "2"),
        pin("l11", "room", 271, 245, 54, 64, "11"),
        pin("l3", "room", 333, 316, 54, 64, "3"),
        pin("l10", "room", 271, 316, 54, 64, "10"),
        pin("l4", "room", 333, 387, 54, 64, "4"),
        pin("l9", "room", 271, 387, 54, 64, "9"),
        pin("l5", "room", 333, 458, 54, 64, "5"),
        pin("l8", "room", 271, 458, 54, 64, "8"),
        pin("l6", "room", 333, 529, 54, 64, "6"),
        pin("l7", "room", 271, 529, 54, 64, "7"),
        pin("r1", "rink", 488, 365, 174, 483, "Rink A NHL"),
        pin("r2", "rink", 114, 365, 174, 483, "Rink B NHL"),
        pin("shop", "token", 521, 724, 55, 57, "", "ShoppingBag"),
        pin("lift", "token", 215, 749, 50, 57, "", "ArrowUpDown"),
        pin("wc", "token", 153, 701, 56, 57, "", "Toilet"),
        pin("other", "door", 167, 820, 54, 57, "", "DoorOpen"),
        pin("desk", "token", 303, 694, 55, 57, "", "Info"),
        pin("main", "door", 375, 839, 118, 57, "East", "DoorOpen"),
      ],
      image: "snoqualmie-floor-portrait.svg",
      transform: "translate(604 0) rotate(90)",
    },
  },
  upper: {
    wide: {
      width: 908,
      height: 604,
      pins: [
        pin(
          "main",
          "callout",
          656.04,
          207.07,
          0,
          0,
          "East lobby",
          "DoorOpen",
          undefined,
          [573, 313.1],
        ),
        pin(
          "other",
          "callout",
          618.12,
          485.74,
          0,
          0,
          "SE doors",
          "DoorOpen",
          undefined,
          [548.1, 376.7],
        ),
        pin(
          "@south",
          "callout",
          353.61,
          518.63,
          0,
          0,
          "South",
          "SquareParking",
          undefined,
          [470.6, 473.6],
        ),
      ],
      outline: {
        at: "translate(454 302) scale(2.768)",
        d: "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
      },
    },
    narrow: {
      width: 604,
      height: 661,
      pins: [
        pin(
          "main",
          "callout",
          441.59,
          235.53,
          0,
          0,
          "East lobby",
          "DoorOpen",
          undefined,
          [420.6, 341.5],
        ),
        pin(
          "other",
          "callout",
          435.77,
          513.97,
          0,
          0,
          "SE doors",
          "DoorOpen",
          undefined,
          [395.8, 405],
        ),
        pin(
          "@south",
          "callout",
          201.55,
          546.5,
          0,
          0,
          "South",
          "SquareParking",
          undefined,
          [318.5, 501.5],
        ),
      ],
      outline: {
        at: "translate(302 330.5) scale(2.758)",
        d: "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
      },
    },
  },
  places: {
    ...snoqualmieRooms(),
    main: {
      name: "East lobby",
      hint: "East lobby",
      terms: "entrance lobby door enter parking arrival",
      way: {
        steps: [lobby, frontDesk],
        path: [825, 304],
      },
      alternate: {
        steps: [lobby, frontDesk],
        path: [825, 304],
      },
    },
    desk: {
      name: "Front desk",
      hint: "At check-in",
      terms: "registration staff help lobby check in lost items rental keys",
      way: {
        steps: [lobby, frontDeskFromLobby],
        path: "M825 304H728V305H724",
      },
      alternate: {
        steps: [sideDoors, frontDeskFromLobby],
        path: "M789 366L777 343H728V305H724",
      },
    },
    roomArea: {
      name: "Room assignments",
      hint: "Near the entrance",
      terms:
        "screens display assignment board tv lockers locker rooms changing",
      way: {
        steps: [lobby, roomAssignments],
        path: "M825 304H728V305H724",
      },
      alternate: {
        steps: [sideDoors, roomAssignments],
        path: "M789 366L777 343H728V305H724",
      },
    },
    shop: {
      name: "Pro shop",
      hint: "Rink A end of the lobby",
      terms: "blade skate sharpening elevate gear",
      way: {
        steps: [lobby, elevateSporting],
        path: "M825 304H728V117",
      },
      alternate: {
        steps: [sideDoors, elevateSporting],
        path: "M789 366L777 343H728V117",
      },
    },
    wc: {
      name: "Restrooms",
      hint: "Rink B side of the lobby",
      terms: "bathrooms toilet family washroom",
      way: {
        steps: [lobby, restrooms],
        path: "M825 304H728V389H701V417",
      },
      alternate: {
        steps: [sideDoors, restrooms],
        path: "M789 366L777 343H728V389H701V417",
      },
    },
    lift: {
      name: "Elevator",
      hint: "By the southeast stairs",
      terms: "accessibility mezzanine upstairs",
      way: {
        steps: [lobby, elevator],
        path: "M825 304H728V349L746 359",
      },
      alternate: {
        steps: [sideDoors, elevator],
        path: [790, 369],
      },
    },
    other: {
      name: "Southeast doors",
      hint: "By the stairs · Check access",
      terms: "second entrance",
      way: {
        steps: [southeastCorner, lobbyFromLobby],
        path: [790, 369],
      },
      alternate: {
        steps: [southeastCorner, lobbyFromLobby],
        path: [790, 369],
      },
    },
    r1: {
      name: "Rink A",
      hint: "North · Right from the lobby",
      terms: "sheet rink ice hockey 1",
      way: {
        steps: [lobby, rinkA],
        path: "M825 304H728V222H540V206",
      },
      alternate: {
        steps: [sideDoors, rinkA],
        path: "M789 366L777 343H728V222H540V206",
      },
    },
    r2: {
      name: "Rink B",
      hint: "South · Left from the lobby",
      terms: "sheet rink ice hockey 2",
      way: {
        steps: [lobby, rinkB],
        path: "M825 304H728V390H540V405",
      },
      alternate: {
        steps: [sideDoors, rinkB],
        path: "M789 366L777 343H728V390H540V405",
      },
    },
  },
  trips: {
    lot: {
      name: "East parking",
      hint: "Closest to the main lobby",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              647.46,
              415.22,
              0,
              0,
              "East lobby",
              "DoorOpen",
              undefined,
              [565.46, 348.22],
            ),
            pin(
              "@lot",
              "callout",
              646.37,
              181.1,
              0,
              0,
              "Parking",
              "SquareParking",
              undefined,
              [595.37, 272.1],
            ),
            pin(
              "@south",
              "callout",
              392.87,
              564,
              0,
              0,
              "South",
              "SquareParking",
              undefined,
              [464.87, 505.89],
            ),
          ],
          streets: {
            base: "snoqualmie-streets.svg",
            center: [448.56, 337.34],
            scale: 2.71856,
            outline:
              "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
            names: [[296.32, 122.57, 16, "SE Douglas St"]],
          },
          path: "M595 272L595 348L565 348",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              475.04,
              481.25,
              0,
              0,
              "East lobby",
              "DoorOpen",
              undefined,
              [393.04, 414.25],
            ),
            pin(
              "@lot",
              "callout",
              468.47,
              261.07,
              0,
              0,
              "Parking",
              "SquareParking",
              undefined,
              [417.47, 352.07],
            ),
            pin(
              "@south",
              "callout",
              238.88,
              603.04,
              0,
              0,
              "South",
              "SquareParking",
              undefined,
              [310.88, 543.04],
            ),
          ],
          streets: {
            base: "snoqualmie-streets.svg",
            center: [297.56, 405.37],
            scale: 2.22059,
            outline:
              "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
            names: [
              [173.21, 229.94, 16, "SE Douglas St"],
              [430.79, 141.07, -80, "Bracken Pl SE"],
            ],
          },
          path: "M417 352L417 414L393 414",
        },
      },
    },
    south: {
      name: "South parking",
      hint: "Southeast corner",
      entrance: "other",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "other",
              "callout",
              622.99,
              477.74,
              0,
              0,
              "SE doors",
              "DoorOpen",
              undefined,
              [540.99, 410.74],
            ),
            pin(
              "@south",
              "callout",
              394.87,
              564,
              0,
              0,
              "South lot",
              "SquareParking",
              undefined,
              [464.87, 505.89],
            ),
          ],
          streets: {
            base: "snoqualmie-streets.svg",
            center: [448.56, 337.34],
            scale: 2.71856,
            outline:
              "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
            names: [[296.32, 122.57, 16, "SE Douglas St"]],
          },
          path: "M465 506L495 484L525 446L541 411",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "other",
              "callout",
              455.06,
              532.32,
              0,
              0,
              "SE doors",
              "DoorOpen",
              undefined,
              [373.06, 465.32],
            ),
            pin(
              "@south",
              "callout",
              240.88,
              610.04,
              0,
              0,
              "South lot",
              "SquareParking",
              undefined,
              [310.88, 543.04],
            ),
          ],
          streets: {
            base: "snoqualmie-streets.svg",
            center: [297.56, 405.37],
            scale: 2.22059,
            outline:
              "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
            names: [
              [173.21, 229.94, 16, "SE Douglas St"],
              [430.79, 145.56, -80, "Bracken Pl SE"],
            ],
          },
          path: "M311 543L335 525L360 494L373 465",
        },
      },
    },
    bus: {
      name: "Metro 215",
      hint: "Douglas Ave SE and Baker Ave SE",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              813.74,
              564,
              0,
              0,
              "East lobby",
              "DoorOpen",
              undefined,
              [731.74, 506.49],
            ),
            pin(
              "@bus",
              "callout",
              218.71,
              41,
              0,
              0,
              "215",
              "BusFront",
              undefined,
              [158.71, 76.91],
            ),
          ],
          streets: {
            base: "snoqualmie-transit-streets.svg",
            center: [698.93, 503.44],
            scale: 0.76303,
            outline:
              "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
            names: [
              [240.35, 195.94, 54, "Douglas Ave SE"],
              [521.15, 417.98, 29, "SE Douglas St"],
            ],
          },
          path: "M159 77L209 117L238 169L258 235L260 240L273 258L298 281L313 283L346 301L420 325L467 346L536 393L595 422L649 440L733 457L742 459L740 506L732 506",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              508,
              599.15,
              0,
              0,
              "East lobby",
              "DoorOpen",
              undefined,
              [513.4, 532.15],
            ),
            pin(
              "@bus",
              "callout",
              137.24,
              149.17,
              0,
              0,
              "215",
              "BusFront",
              undefined,
              [77.24, 205.17],
            ),
          ],
          streets: {
            base: "snoqualmie-transit-streets.svg",
            center: [488.43, 529.82],
            scale: 0.58077,
            outline:
              "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
            names: [
              [139.38, 295.77, 54, "Douglas Ave SE"],
              [353.11, 464.78, 29, "SE Douglas St"],
            ],
          },
          path: "M77 205L116 236L138 275L153 325L154 329L164 343L183 361L195 362L220 376L276 394L312 410L365 446L409 468L451 482L514 494L521 496L520 532L513 532",
        },
      },
    },
    foot: {
      name: "SE Douglas St",
      hint: "Across from Bracken Pl SE",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              647.46,
              415.22,
              0,
              0,
              "East lobby",
              "DoorOpen",
              undefined,
              [565.46, 348.22],
            ),
            pin(
              "@foot",
              "callout",
              554.8,
              95.38,
              0,
              0,
              "Approach",
              "Footprints",
              undefined,
              [600.8, 182.38],
            ),
          ],
          streets: {
            base: "snoqualmie-streets.svg",
            center: [448.56, 337.34],
            scale: 2.71856,
            outline:
              "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
            names: [[296.32, 122.57, 16, "SE Douglas St"]],
          },
          path: "M601 182L595 239L595 348L565 348",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              475.04,
              481.25,
              0,
              0,
              "East lobby",
              "DoorOpen",
              undefined,
              [393.04, 414.25],
            ),
            pin(
              "@foot",
              "callout",
              375.91,
              191.79,
              0,
              0,
              "Approach",
              "Footprints",
              undefined,
              [421.91, 278.79],
            ),
          ],
          streets: {
            base: "snoqualmie-streets.svg",
            center: [297.56, 405.37],
            scale: 2.22059,
            outline:
              "M-30 -40L40 -27 46 15 38 19 34 30 24 31 22 42 -39 31 -45 15Z",
            names: [[173.21, 229.94, 16, "SE Douglas St"]],
          },
          path: "M422 279L417 325L417 414L393 414",
        },
      },
    },
  },
};
