import { pin, type Survey } from "../model";

const storefront: [string, string] = [
  "West entrance",
  "Use the glass doors under the curved white canopy on the parking lot side.",
];
export const renton: Survey = {
  doors: ["main"],
  photo: "renton.svg",
  alt: "Curving white canopy over the parking-side entrance in Renton.",
  landmark:
    "Use the glass doors under the curved white canopy on the parking lot side.",
  evidence:
    "The large and small sheets are drawn from aerial and rink-side views. The 2018 room survey has no door numbers. Ask at the window for the actual door.",
  rooms:
    "The entrance posting gives your room. Staff at the information window can point out the right corridor for either sheet.",
  floor: {
    wide: {
      width: 908,
      height: 604,
      pins: [
        pin("r1", "rink", 471, 177, 530, 224, "Large Ice NHL"),
        pin("r2", "rink", 684, 427, 310, 130, "Small Ice"),
        pin("wc", "service", 431, 349, 168, 52, "Restrooms", "Toilet"),
        pin("desk", "service", 248, 357, 172, 52, "Info window", "Info"),
        pin("main", "door", 96, 280, 166, 52, "Entrance", "DoorOpen"),
      ],
      image: "renton-floor.svg",
    },
    narrow: {
      width: 604,
      height: 908,
      pins: [
        pin("r1", "rink", 427, 471, 224, 530, "Large Ice NHL"),
        pin("r2", "rink", 177, 684, 130, 310, "Small Ice"),
        pin("wc", "token", 255, 451, 55, 57, "", "Toilet"),
        pin("desk", "token", 247, 248, 55, 57, "", "Info"),
        pin("main", "door", 324, 86, 62, 57, "", "DoorOpen"),
      ],
      image: "renton-floor-portrait.svg",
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
          322.73,
          178.32,
          0,
          0,
          "White canopy",
          "DoorOpen",
          undefined,
          [337.7, 274.3],
        ),
        pin(
          "@lot",
          "callout",
          330.83,
          400.62,
          0,
          0,
          "Parking",
          "SquareParking",
          undefined,
          [276.8, 282.6],
        ),
      ],
      outline: {
        at: "translate(454 302) scale(2.768)",
        d: "M-43 -23L-34 -21 -35 -27 33 -31 36 11 46 10 49 29 6 34 4 17 -34 20 -35 15 -42 12Z",
      },
    },
    narrow: {
      width: 604,
      height: 661,
      pins: [
        pin(
          "main",
          "callout",
          171.16,
          206.92,
          0,
          0,
          "White canopy",
          "DoorOpen",
          undefined,
          [186.2, 302.9],
        ),
        pin(
          "@lot",
          "callout",
          179.49,
          429.19,
          0,
          0,
          "Parking",
          "SquareParking",
          undefined,
          [125.5, 311.2],
        ),
      ],
      outline: {
        at: "translate(302 330.5) scale(2.758)",
        d: "M-43 -23L-34 -21 -35 -27 33 -31 36 11 46 10 49 29 6 34 4 17 -34 20 -35 15 -42 12Z",
      },
    },
  },
  places: {
    main: {
      name: "West entrance",
      hint: "White canopy",
      terms: "entrance lobby door enter parking arrival",
      way: {
        steps: [
          storefront,
          ["Information window", "Look across from the ice viewing windows."],
        ],
        path: [123, 313],
      },
    },
    desk: {
      name: "Information window",
      hint: "At check-in",
      terms: "registration staff help lobby check in lost items rental keys",
      way: {
        steps: [
          storefront,
          [
            "Information window",
            "The information window faces the ice viewing windows.",
          ],
        ],
        path: "M128 314V357H154",
        narrowPath: "M128 314V357H211",
      },
    },
    roomArea: {
      name: "Room assignments",
      hint: "Near the entrance",
      terms:
        "screens display assignment board tv lockers locker rooms changing",
      way: {
        steps: [
          storefront,
          [
            "Room assignments",
            "Check the screens near the entrance. If the posting is missing, ask at the desk.",
          ],
        ],
        path: "M128 314V357H154",
        narrowPath: "M128 314V357H211",
      },
    },
    wc: {
      name: "Restrooms",
      hint: "Between the sheets",
      terms: "bathrooms toilet washroom",
      way: {
        steps: [
          storefront,
          [
            "Restrooms",
            "Find the Restrooms sign on the wall between the two sheets, along Large Ice.",
          ],
        ],
      },
    },
    r1: {
      name: "Large Ice",
      hint: "NHL sheet",
      terms: "sheet rink ice hockey 1",
      way: {
        steps: [
          storefront,
          [
            "Large Ice",
            "Look straight through the lobby windows for the NHL sheet. Follow the Large Ice signs to the boards.",
          ],
        ],
      },
    },
    r2: {
      name: "Small Ice",
      hint: "Reduced-size sheet",
      terms: "sheet rink ice hockey 2",
      way: {
        steps: [
          storefront,
          [
            "Small Ice",
            "Facing Large Ice, follow signs to the right. The smaller sheet is beyond the steel columns.",
          ],
        ],
      },
    },
  },
  trips: {
    lot: {
      name: "West lot",
      hint: "Off 164th Ave SE",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              540.83,
              225.09,
              0,
              0,
              "White canopy",
              "DoorOpen",
              undefined,
              [437.83, 213.09],
            ),
            pin(
              "@lot",
              "callout",
              338.56,
              149.17,
              0,
              0,
              "Parking",
              "SquareParking",
              undefined,
              [378.56, 221.17],
            ),
          ],
          streets: {
            base: "renton-streets.svg",
            center: [551, 240.03],
            scale: 2.69436,
            outline:
              "M-43 -23L-34 -21 -35 -27 33 -31 36 11 46 10 49 29 6 34 4 17 -34 20 -35 15 -42 12Z",
            names: [],
          },
          path: "M379 221L397 213L438 213",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              392.67,
              320.7,
              0,
              0,
              "White canopy",
              "DoorOpen",
              undefined,
              [289.67, 308.7],
            ),
            pin(
              "@lot",
              "callout",
              204.48,
              242.87,
              0,
              0,
              "Parking",
              "SquareParking",
              undefined,
              [244.48, 314.87],
            ),
          ],
          streets: {
            base: "renton-streets.svg",
            center: [375.96, 329.25],
            scale: 2.05442,
            outline:
              "M-43 -23L-34 -21 -35 -27 33 -31 36 11 46 10 49 29 6 34 4 17 -34 20 -35 15 -42 12Z",
            names: [
              [147.92, 128.87, -90, "164th Ave SE"],
              [330.76, 717.53, 3, "SE 128th St"],
            ],
          },
          path: "M244 315L259 309L290 309",
        },
      },
    },
    bus: {
      name: "Metro 111",
      hint: "SE 128th St at 164th Ave SE",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              538.62,
              161.44,
              0,
              0,
              "White canopy",
              "DoorOpen",
              undefined,
              [435.62, 149.44],
            ),
            pin(
              "@bus",
              "callout",
              385.08,
              556.67,
              0,
              0,
              "111",
              "BusFront",
              undefined,
              [419.08, 498.67],
            ),
          ],
          streets: {
            base: "renton-streets.svg",
            center: [512.82, 167.82],
            scale: 1.83806,
            outline:
              "M-43 -23L-34 -21 -35 -27 33 -31 36 11 46 10 49 29 6 34 4 17 -34 20 -35 15 -42 12Z",
            names: [
              [308.79, 142.09, -90, "164th Ave SE"],
              [497.73, 515.21, 3, "SE 128th St"],
            ],
          },
          path: "M419 499L335 491L329 273L414 263L408 149L436 149",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              387.49,
              243.19,
              0,
              0,
              "White canopy",
              "DoorOpen",
              undefined,
              [284.49, 231.19],
            ),
            pin(
              "@bus",
              "callout",
              234.74,
              621.83,
              0,
              0,
              "111",
              "BusFront",
              undefined,
              [268.74, 563.83],
            ),
          ],
          streets: {
            base: "renton-streets.svg",
            center: [358.02, 248.7],
            scale: 1.75072,
            outline:
              "M-43 -23L-34 -21 -35 -27 33 -31 36 11 46 10 49 29 6 34 4 17 -34 20 -35 15 -42 12Z",
            names: [
              [163.69, 224.19, -90, "164th Ave SE"],
              [360.29, 579.58, 3, "SE 128th St"],
            ],
          },
          path: "M269 564L188 557L183 348L263 340L258 231L284 231",
        },
      },
    },
    foot: {
      name: "164th Ave SE",
      hint: "North of SE 128th St",
      entrance: "main",
      route: {
        wide: {
          width: 908,
          height: 604,
          pins: [
            pin(
              "main",
              "callout",
              540.83,
              225.09,
              0,
              0,
              "White canopy",
              "DoorOpen",
              undefined,
              [437.83, 213.09],
            ),
            pin(
              "@foot",
              "callout",
              214.01,
              303.91,
              0,
              0,
              "Approach",
              "Footprints",
              undefined,
              [260.01, 390.91],
            ),
          ],
          streets: {
            base: "renton-streets.svg",
            center: [551, 240.03],
            scale: 2.69436,
            outline:
              "M-43 -23L-34 -21 -35 -27 33 -31 36 11 46 10 49 29 6 34 4 17 -34 20 -35 15 -42 12Z",
            names: [[251.92, 200.71, -90, "164th Ave SE"]],
          },
          path: "M260 391L406 380L397 213L438 213",
        },
        narrow: {
          width: 604,
          height: 753,
          pins: [
            pin(
              "main",
              "callout",
              392.67,
              320.7,
              0,
              0,
              "White canopy",
              "DoorOpen",
              undefined,
              [289.67, 308.7],
            ),
            pin(
              "@foot",
              "callout",
              108.08,
              357.3,
              0,
              0,
              "Approach",
              "Footprints",
              undefined,
              [154.08, 444.3],
            ),
          ],
          streets: {
            base: "renton-streets.svg",
            center: [375.96, 329.25],
            scale: 2.05442,
            outline:
              "M-43 -23L-34 -21 -35 -27 33 -31 36 11 46 10 49 29 6 34 4 17 -34 20 -35 15 -42 12Z",
            names: [
              [147.92, 243.3, -90, "164th Ave SE"],
              [330.76, 717.53, 3, "SE 128th St"],
            ],
          },
          path: "M154 444L265 436L259 309L290 309",
        },
      },
    },
  },
};
