import type { Keyframe, Pair, Scene } from "./motion";

// Use the same rink, partners and read time on both sides of a comparison.
// Only the tracks or calls that demonstrate the mistake need to change.
type Setup = Omit<
  Scene,
  "asset" | "title" | "focus" | "role" | "beats" | "tracks"
> &
  Partial<Pick<Scene, "tracks">>;
type Take = Pick<Scene, "title" | "beats" | "tracks"> &
  Partial<Pick<Scene, "facing" | "calls">>;

function comparison(
  index: number,
  setup: Setup,
  show: Take,
  avoid: Take,
): Pair {
  function side(take: Take, name: "show" | "avoid"): Scene {
    return {
      ...setup,
      ...take,
      focus: "G",
      role: "G · Goalie",
      asset: `d${index}-${name}`,
      tracks: { ...setup.tracks, ...take.tracks },
    };
  }
  return { show: side(show, "show"), avoid: side(avoid, "avoid") };
}

// Each waypoint here is a complete stop. Ease the push and brake between
// stops. Puck flights and continuous skating use explicit frames instead.
function stops(first: Keyframe, ...rest: Keyframe[]): Keyframe[] {
  const frames = [first];
  let [t, x, y] = first;
  for (const next of rest) {
    const [end, a, b] = next;
    if (x !== a || y !== b) {
      for (const p of [0.15, 0.35, 0.65, 0.85]) {
        const d = p * p * (3 - 2 * p);
        frames.push([t + (end - t) * p, x + (a - x) * d, y + (b - y) * d]);
      }
    }
    frames.push(next);
    [t, x, y] = next;
  }
  return frames;
}

// Around the left corner on a 28-foot radius, then along the end boards.
const rim: Keyframe[] = [
  [0, 47.1, 0.4],
  [9, 47.1, 0.4],
  [18, 28, 0.4],
  [21, 22.62, 0.93],
  [24, 17.44, 2.5],
  [27, 12.67, 5.05],
  [30, 8.48, 8.48],
  [33, 5.05, 12.67],
  [36, 2.5, 17.44],
  [39, 0.93, 22.62],
  [42, 0.4, 28],
  [49, 0.4, 35.9],
];

const rebound: Keyframe[] = [
  [0, 36, 42.5],
  [11, 36, 42.5],
  [25, 18.5, 41.2],
  [35, 23, 33.35],
  [45, 26.8, 26.71],
  [54, 29.5, 22],
];

export const goalieMotion = {
  d40: comparison(
    40,
    {
      view: [5, 37.1, 18, 10.8],
      duration: 6,
      decision: 50,
      cueAt: [34, 68],
    },
    {
      title: "Touch the post and hold",
      tracks: {
        G: stops(
          [0, 11.7, 42.5],
          [6, 11.7, 42.5],
          [34, 11.7, 44.8],
          [68, 11.7, 44.8],
          [95, 11.7, 42.5],
          [100, 11.7, 42.5],
        ),
      },
      beats: [
        "Face up ice and shuffle along the goal line.",
        "Feel the skate touch the post. Hold the seal for two seconds.",
        "Push back to the middle under control.",
      ],
    },
    {
      title: "Stopping short of the post",
      tracks: {
        G: stops(
          [0, 11.7, 42.5],
          [6, 11.7, 42.5],
          [34, 11.7, 43.5],
          [68, 11.7, 43.5],
          [95, 11.7, 42.5],
          [100, 11.7, 42.5],
        ),
      },
      beats: [
        "G starts in the middle of the goal mouth.",
        "The skate stops short. The gap stays open during the hold.",
        "G returns without touching the post.",
      ],
    },
  ),
  d41: comparison(
    41,
    {
      view: [2, 32, 35, 21],
      cones: [
        [23, 34.5],
        [23, 50.5],
      ],
      sight: [
        [0, 8, 23, 34.5],
        [9, 58, 23, 50.5],
        [59, 100, 23, 34.5],
      ],
      duration: 6,
      decision: 48,
      cueAt: [34, 58],
    },
    {
      title: "Stop on the new angle",
      tracks: {
        G: stops(
          [0, 16, 39.17],
          [9, 16, 39.17],
          [38, 16, 45.83],
          [58, 16, 45.83],
          [83, 16, 39.17],
          [100, 16, 39.17],
        ),
      },
      facing: [
        [0, -34],
        [8, -34],
        [32, 34],
        [58, 34],
        [78, -34],
        [100, -34],
      ],
      beats: [
        "Look across and push toward the other cone’s line.",
        "Brake on the lead skate and face the cone. Hold for one second.",
        "Push back and settle on the first line.",
      ],
    },
    {
      title: "Gliding past the line",
      tracks: {
        G: stops(
          [0, 16, 39.17],
          [9, 16, 39.17],
          [44, 16, 47.6],
          [48, 16, 47.6],
          [62, 16, 45.83],
          [67, 16, 45.83],
          [90, 16, 39.17],
          [100, 16, 39.17],
        ),
      },
      beats: [
        "G starts on the upper cone’s line.",
        "Late braking carries G past the lower cone’s line.",
        "G needs an extra step to get back on angle before returning.",
      ],
    },
  ),
  d42: comparison(
    42,
    {
      view: [3, 34.1, 28, 16.8],
      cones: [
        [23, 36.5],
        [23, 48.5],
      ],
      sight: [[20, 100, 23, 36.5]],
      duration: 5,
      decision: 52,
      cueAt: [20, 69],
      calls: [{ from: 0, to: 19, text: "Butterfly", corner: "bottom-right" }],
    },
    {
      title: "Look, rise and move",
      tracks: {
        G: stops(
          [0, 14, 42.5],
          [23, 14, 42.5],
          [61, 16.36, 39.82],
          [100, 16.36, 39.82],
        ),
      },
      facing: [
        [0, 0],
        [14, 0],
        [23, -27],
        [100, -27],
      ],
      beats: [
        "Start in a comfortable butterfly, facing up ice.",
        "Look to the upper cone. Bring the right skate under you and push left as you rise.",
        "Stop in stance on the new line and hold for one second.",
      ],
    },
    {
      title: "Standing before finding the angle",
      tracks: {
        G: stops(
          [0, 14, 42.5],
          [23, 14, 42.5],
          [56, 17, 42.5],
          [65, 17, 42.5],
          [96, 16.36, 39.82],
          [100, 16.36, 39.82],
        ),
      },
      facing: [
        [0, 0],
        [56, 0],
        [65, -27],
        [100, -27],
      ],
      beats: [
        "G starts in the same butterfly.",
        "G gets up facing straight ahead and moves into the middle.",
        "A second push is needed to reach the cone’s line.",
      ],
    },
  ),
  d43: comparison(
    43,
    {
      view: [5, 26, 34, 20.4],
      cones: [
        [25, 33.38],
        [27, 35.62],
      ],
      tracks: { G: [17, 42.5] },
      duration: 4,
      decision: 61,
      cueAt: [28, 71],
      puckTrail: 38,
    },
    {
      title: "Push through the middle of the gate",
      tracks: {
        p: [
          [0, 18.35, 41.3],
          [23, 18.35, 41.3],
          [30, 18.8, 40.9],
          [36, 19.6, 40.2],
          [61, 26, 34.5],
          [78, 29.1, 31.75],
          [100, 31, 30.06],
        ],
      },
      beats: [
        "Check the lane and move both hands into the passing grip.",
        "Sweep low toward the space between the cones.",
        "Bring the blocker back to the paddle before collecting.",
      ],
    },
    {
      title: "Pulling the pass inside",
      tracks: {
        p: [
          [0, 18.35, 41.3],
          [23, 18.35, 41.3],
          [30, 18.8, 41.13],
          [36, 19.6, 40.85],
          [61, 26, 38.5],
          [78, 29.1, 37.37],
          [100, 31, 36.68],
        ],
      },
      beats: [
        "G starts with the same clear lane.",
        "The blade finishes across the body and the puck slides inside the gate.",
        "The puck misses both cones on the low side.",
      ],
    },
  ),
  d44: comparison(
    44,
    {
      view: [5, 32, 35, 21],
      tracks: { G: [15.8, 42.5], A: [31, 44.5] },
      duration: 5,
      decision: 65,
      cueAt: [46, 75],
      puckTrail: 30,
    },
    {
      title: "Slow the feed and cover",
      tracks: {
        p: [
          [0, 29.5, 42.5],
          [13, 29.5, 42.5],
          [33, 23.3, 42.5],
          [53, 17.8, 42.5],
          [62, 17.2, 42.9],
          [70, 16.9, 43.1],
          [100, 16.9, 43.1],
        ],
      },
      calls: [
        { from: 0, to: 12, text: "G · Pass", corner: "top-right" },
        { from: 75, to: 100, text: "G · Covered", corner: "top-right" },
      ],
      beats: [
        "G calls for a slow feed from A.",
        "Cushion the puck with the paddle and cover it with the glove.",
        "Call “covered” once the puck is secure. A waits.",
      ],
    },
    {
      title: "Leaving the puck out of reach",
      tracks: {
        p: [
          [0, 29.5, 42.5],
          [13, 29.5, 42.5],
          [33, 23.3, 42.5],
          [53, 17.8, 42.5],
          [66, 20.7, 43.15],
          [81, 22.4, 43.54],
          [100, 23.2, 43.72],
        ],
      },
      calls: [
        { from: 0, to: 12, text: "G · Pass", corner: "top-right" },
        { from: 75, to: 100, text: "G · Loose", corner: "top-right" },
      ],
      beats: [
        "A sends the same slow pass along the ice.",
        "The puck bounces off a stiff paddle and escapes the glove.",
        "G calls “loose”. Stop and reset without a chase.",
      ],
    },
  ),
  d45: comparison(
    45,
    {
      view: [4, 34.1, 28, 16.8],
      duration: 6,
      decision: 64,
      cueAt: [30, 69],
      tracks: {
        A: [27, 42.5],
        p: stops(
          [0, 25.5, 39.5],
          [14, 25.5, 39.5],
          [58, 25.5, 45.5],
          [100, 25.5, 45.5],
        ),
      },
      sight: [
        [0, 14, 25.5, 39.5],
        [58, 100, 25.5, 45.5],
      ],
    },
    {
      title: "Line up with the puck",
      tracks: {
        G: stops(
          [0, 16.87, 41.29],
          [16, 16.87, 41.29],
          [34, 17, 42.5],
          [38, 17, 42.5],
          [60, 16.87, 43.71],
          [100, 16.87, 43.71],
        ),
      },
      facing: [
        [0, -12],
        [16, -12],
        [38, 0],
        [60, 12],
        [100, 12],
      ],
      beats: [
        "A moves the puck while keeping both skates still.",
        "Shuffle with the puck and turn to face the blade.",
        "A checks the line from the puck through G to net centre.",
      ],
    },
    {
      title: "Staying square to the skater",
      tracks: {
        G: stops(
          [0, 16.87, 41.29],
          [16, 16.87, 41.29],
          [34, 17, 42.5],
          [100, 17, 42.5],
        ),
      },
      facing: [
        [0, -12],
        [16, -12],
        [34, 0],
        [100, 0],
      ],
      beats: [
        "A starts the same pull across.",
        "G stops in the middle as the puck continues to the side.",
        "The line from the blade to net centre passes beside G.",
      ],
    },
  ),
  d46: comparison(
    46,
    {
      view: [-1, 32.3, 34, 20.4],
      duration: 7,
      decision: 54,
      cueAt: [35, 72],
      tracks: {
        A: [
          [0, 5.6, 34.5],
          [10, 5.6, 34.5],
          [21, 5.6, 35.8],
          [73, 5.6, 48.2],
          [84, 5.6, 49.5],
          [100, 5.6, 49.5],
        ],
        p: [
          [0, 3.7, 35.5],
          [10, 3.7, 35.5],
          [21, 3.7, 36.8],
          [73, 3.7, 49.2],
          [84, 3.7, 50.5],
          [100, 3.7, 50.5],
        ],
      },
    },
    {
      title: "Switch shoulders behind the net",
      tracks: {
        G: stops(
          [0, 11.7, 40.2],
          [36, 11.7, 40.2],
          [47, 11.7, 42.5],
          [53, 11.7, 42.5],
          [64, 11.7, 44.8],
          [100, 11.7, 44.8],
        ),
      },
      calls: [{ from: 65, to: 100, text: "G · Right", corner: "top-right" }],
      beats: [
        "Hold the first post as A approaches the back of the net.",
        "Look through the mesh, switch shoulders and shuffle with the puck.",
        "Seal the far post and call the side as A comes into view.",
      ],
    },
    {
      title: "Leaving the near post early",
      tracks: {
        G: stops(
          [0, 11.7, 40.2],
          [13, 11.7, 40.2],
          [31, 11.7, 44.8],
          [100, 11.7, 44.8],
        ),
      },
      beats: [
        "G pushes across while A can still turn back.",
        "G is already on the far post as the puck passes behind the net.",
        "A continues across this time. A reversal would have left the first post open.",
      ],
    },
  ),
  d47: comparison(
    47,
    {
      view: [3, 27.5, 50, 30],
      duration: 7,
      decision: 62,
      cueAt: [31, 71],
      cones: [
        [29, 36.5],
        [29, 48.5],
      ],
      tracks: {
        A: [
          [0, 48, 42.5],
          [8, 48, 42.5],
          [18, 46.6, 42.5],
          [60, 32.8, 42.5],
          [70, 31.4, 42.5],
          [100, 31.4, 42.5],
        ],
        p: [
          [0, 46, 42.5],
          [8, 46, 42.5],
          [18, 44.6, 42.5],
          [60, 30.8, 42.5],
          [70, 29.4, 42.5],
          [100, 29.4, 42.5],
        ],
      },
      calls: [{ from: 0, to: 9, text: "G · Go", corner: "top-left" }],
    },
    {
      title: "Stay with the approaching puck",
      tracks: {
        G: stops(
          [0, 19, 42.5],
          [32, 19, 42.5],
          [70, 17, 42.5],
          [100, 17, 42.5],
        ),
      },
      beats: [
        "A closes the distance as G holds above the crease.",
        "Back up with short C-cuts as A glides in.",
        "A stops short of the cones. G settles at the crease edge.",
      ],
    },
    {
      title: "Giving up depth too soon",
      tracks: {
        G: stops([0, 19, 42.5], [8, 19, 42.5], [55, 13, 42.5], [100, 13, 42.5]),
      },
      beats: [
        "G starts retreating as soon as A moves.",
        "G reaches the back of the crease before A has stopped.",
        "Little space remains for a further retreat.",
      ],
    },
  ),
  d48: comparison(
    48,
    {
      view: [3, 29.3, 44, 26.4],
      duration: 6,
      decision: 56,
      cueAt: [39, 68],
      tracks: {
        A: [39, 42.5],
        B: [
          [0, 28, 32],
          [12, 28, 32],
          [22, 28, 33.4],
          [76, 28, 51.6],
          [86, 28, 53],
          [100, 28, 53],
        ],
        p: stops(
          [0, 37, 42.5],
          [37, 37, 42.5],
          [54, 37, 45.5],
          [100, 37, 45.5],
        ),
      },
      sight: [
        [0, 37, 37, 42.5],
        [54, 100, 37, 45.5],
      ],
    },
    {
      title: "Find the blade as the screen crosses",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [43, 17, 42.5],
          [60, 16.96, 43.19],
          [100, 16.96, 43.19],
        ),
      },
      calls: [{ from: 56, to: 80, text: "G · Right", corner: "top-right" }],
      beats: [
        "Watch A’s blade as B starts to cross.",
        "Look around B and call the side as the puck moves.",
        "Finish on the puck’s line. A holds the puck throughout.",
      ],
    },
    {
      title: "Following the screen",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [30, 17, 42.5],
          [73, 16.2, 46.1],
          [100, 16.2, 46.1],
        ),
      },
      beats: [
        "B starts across the slot.",
        "G follows B’s body and loses sight of A’s blade.",
        "G finishes wide of the shot line even after the view clears.",
      ],
    },
  ),
  d49: comparison(
    49,
    {
      view: [2, 24, 42, 25.2],
      duration: 7,
      decision: 42,
      cueAt: [31, 53],
      tracks: {
        A: [7, 28],
        B: [36, 42.5],
        p: [
          [0, 9, 30],
          [26, 9, 30],
          [33, 9.6, 30.4],
          [40, 9, 30],
          [53, 9, 30],
          [66, 22, 36.5],
          [79, 34, 42.5],
          [100, 34, 42.5],
        ],
      },
      sight: [[79, 100, 34, 42.5]],
      calls: [{ from: 8, to: 22, text: "G · Go", corner: "top-right" }],
    },
    {
      title: "Wait for the puck to leave",
      tracks: {
        G: stops(
          [0, 11.7, 40.2],
          [53, 11.7, 40.2],
          [81, 17, 42.5],
          [100, 17, 42.5],
        ),
      },
      beats: [
        "Check B’s location and return your eyes to A’s blade.",
        "A fakes the pass. Keep the seal at the post.",
        "Follow the real pass to B. Push out and face the new angle.",
      ],
    },
    {
      title: "Moving on the fake",
      tracks: {
        G: stops(
          [0, 11.7, 40.2],
          [27, 11.7, 40.2],
          [44, 15.4, 41.9],
          [63, 11.7, 40.2],
          [95, 17, 42.5],
          [100, 17, 42.5],
        ),
      },
      beats: [
        "G looks out to the open skater.",
        "G leaves the post while the puck is still on A’s blade.",
        "G is heading back to the post when the real pass starts.",
      ],
    },
  ),
  d50: comparison(
    50,
    {
      view: [-6, -6, 132, 79.2],
      duration: 10,
      decision: 60,
      cueAt: [44, 69],
      puckTrail: 46,
      tracks: {
        A: [49, 3.3],
        B: [15, 64],
      },
    },
    {
      title: "Cushion the rim and find the outlet",
      tracks: {
        G: [
          [0, 14.5, 38.9],
          [5, 14.5, 38.9],
          [11, 13, 37.6],
          [17, 9.8, 36.8],
          [24, 6.1, 37],
          [30, 4.1, 38.5],
          [38, 2.8, 41.6],
          [42, 2.8, 42.5],
          [70, 2.8, 42.5],
          [76, 3.5, 46.3],
          [81, 6, 48.2],
          [86, 9.8, 48.4],
          [91, 12.4, 47.7],
          [97, 14.1, 45.4],
          [100, 14.3, 45.2],
        ],
        p: [
          ...rim,
          [56, 0.4, 42.5],
          [61, 1.1, 43.7],
          [66, 1.5, 44.2],
          [75, 7.65, 54.6],
          [83, 12.8, 63.3],
          [100, 12.8, 63.3],
        ],
      },
      calls: [
        { from: 0, to: 8, text: "G · Rim", corner: "top-right" },
        { from: 58, to: 71, text: "B · Here", corner: "bottom-right" },
      ],
      beats: [
        "Check the route. Go around the near post as A rims the puck.",
        "Set the blade by the boards, stop the puck and look for B’s target.",
        "Pass flat to B, then return around the free post.",
      ],
    },
    {
      title: "Arriving after the puck",
      tracks: {
        G: [
          [0, 14.5, 38.9],
          [33, 14.5, 38.9],
          [39, 13, 37.6],
          [45, 9.8, 36.8],
          [52, 6.1, 37],
          [58, 4.1, 38.5],
          [66, 2.8, 41.6],
          [70, 2.8, 42.5],
          [100, 2.8, 42.5],
        ],
        p: [
          ...rim,
          [56, 0.4, 42.5],
          [70, 0.4, 57],
          [77, 0.8, 61.8],
          [84, 1.38, 64.32],
          [100, 2.11, 66.54],
        ],
      },
      calls: [
        { from: 0, to: 8, text: "G · Rim", corner: "top-right" },
        { from: 66, to: 86, text: "G · Leave", corner: "bottom-right" },
      ],
      beats: [
        "G waits until the puck is already rounding the corner.",
        "The puck passes behind the net before G can get the stick down.",
        "G calls “leave”. Both skaters stop and reset.",
      ],
    },
  ),
  d51: comparison(
    51,
    {
      view: [2, 14, 60, 36],
      duration: 9,
      decision: 67,
      cueAt: [28, 79],
      tracks: { A: [38, 44.5], B: [31, 20.5] },
      puckTrail: 38,
      sight: [
        [0, 10, 36, 42.5],
        [54, 82, 29.5, 22],
      ],
    },
    {
      title: "Stop before the second call",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [29, 17, 42.5],
          [59, 14.7, 38.4],
          [100, 14.7, 38.4],
        ),
        p: [...rebound, [82, 29.5, 22], [97, 16.2, 36.73], [100, 16.2, 36.73]],
      },
      facing: [
        [0, 0],
        [25, 0],
        [46, -48],
        [100, -48],
      ],
      calls: [
        { from: 0, to: 10, text: "G · Ready", corner: "top-right" },
        { from: 54, to: 73, text: "B · Hold", corner: "top-right" },
        { from: 74, to: 86, text: "G · Ready", corner: "top-right" },
      ],
      beats: [
        "On G’s call, A sends one gentle low shot.",
        "B traps the rebound and waits. G follows the puck and settles on the new line.",
        "B shoots low only after a fresh call. End the rep here.",
      ],
    },
    {
      title: "Waiting until the rebound is caught",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [57, 17, 42.5],
          [95, 14.7, 38.4],
          [100, 14.7, 38.4],
        ),
        p: [...rebound, [100, 29.5, 22]],
      },
      facing: [
        [0, 0],
        [54, 0],
        [75, -48],
        [100, -48],
      ],
      calls: [
        { from: 0, to: 10, text: "G · Ready", corner: "top-right" },
        { from: 54, to: 100, text: "B · Hold", corner: "top-right" },
      ],
      beats: [
        "A sends the same first shot.",
        "G waits for B to catch the rebound before turning.",
        "G arrives late. B keeps the puck without a fresh call.",
      ],
    },
  ),
};
