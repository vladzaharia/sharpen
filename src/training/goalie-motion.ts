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
        "A continues across this time. Reversing would have left the first post open.",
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
  d52: comparison(
    52,
    {
      view: [4, 35, 25, 15],
      duration: 6,
      decision: 50,
      cueAt: [34, 66],
      cones: [[24, 42.5]],
      guideLine: [
        [11, 42.5],
        [24, 42.5],
      ],
    },
    {
      title: "Split the goal mouth",
      tracks: {
        G: stops(
          [0, 11.7, 40.2],
          [34, 11.7, 42.5],
          [66, 11.7, 42.5],
          [100, 11.7, 44.8],
        ),
      },
      beats: [
        "Leave the post with the cone in view.",
        "Stop in the middle. Check for an equal gap on both sides.",
        "Finish at the other post.",
      ],
    },
    {
      title: "Sliding past center",
      tracks: {
        G: stops(
          [0, 11.7, 40.2],
          [42, 11.7, 43.8],
          [66, 11.7, 43.8],
          [100, 11.7, 44.8],
        ),
      },
      beats: [
        "G takes a long first shuffle.",
        "The stop leaves more net on the starting side.",
        "G has almost reached the far post before the last push.",
      ],
    },
  ),
  d53: comparison(
    53,
    {
      view: [5, 35, 25, 15],
      duration: 8,
      decision: 50,
      cueAt: [35, 63],
      cones: [
        [14, 36.7],
        [17, 36.7],
      ],
      guideLine: [
        [11, 42.5],
        [24, 42.5],
      ],
    },
    {
      title: "Brake at both marks",
      tracks: {
        G: stops(
          [0, 11.8, 42.5],
          [17, 14, 42.5],
          [26, 14, 42.5],
          [42, 17, 42.5],
          [58, 17, 42.5],
          [74, 14, 42.5],
          [83, 14, 42.5],
          [100, 11.8, 42.5],
        ),
      },
      beats: [
        "C-cut to the first mark and hold.",
        "Push to full depth without drifting to a side.",
        "Retrace both stops on the way back.",
      ],
    },
    {
      title: "Pushing harder with one leg",
      tracks: {
        G: stops(
          [0, 11.8, 42.5],
          [17, 14, 43.3],
          [26, 14, 43.3],
          [42, 17, 44.4],
          [58, 17, 44.4],
          [74, 14, 44.4],
          [83, 14, 44.4],
          [100, 11.8, 44.4],
        ),
      },
      beats: [
        "An uneven push shifts G sideways.",
        "G reaches the top away from the center line.",
        "Backing straight up now leads to a post.",
      ],
    },
  ),
  d54: comparison(
    54,
    {
      view: [3, 30.5, 40, 24],
      duration: 6,
      decision: 50,
      cueAt: [33, 66],
      cones: [
        [24, 33],
        [27, 42.5],
        [24, 52],
      ],
      sight: [
        [0, 14, 24, 33],
        [15, 58, 27, 42.5],
        [59, 100, 24, 52],
      ],
      facing: [
        [0, -36],
        [14, -36],
        [33, 0],
        [58, 0],
        [82, 36],
        [100, 36],
      ],
    },
    {
      title: "Hold depth along the arc",
      tracks: {
        G: stops(
          [0, 15.6, 39.14],
          [10, 15.6, 39.14],
          [38, 16.8, 42.5],
          [58, 16.8, 42.5],
          [86, 15.6, 45.86],
          [100, 15.6, 45.86],
        ),
      },
      beats: [
        "Face the outside cone.",
        "Shuffle a little forward as you move toward the middle.",
        "Follow the curve to the last cone.",
      ],
    },
    {
      title: "Cutting across the crease",
      tracks: {
        G: stops(
          [0, 15.6, 39.14],
          [10, 15.6, 39.14],
          [38, 14.5, 42.5],
          [58, 14.5, 42.5],
          [86, 13.7, 45.86],
          [100, 13.7, 45.86],
        ),
      },
      beats: [
        "G turns toward the middle.",
        "Each shuffle loses depth.",
        "The last stop leaves G deep and outside the new angle.",
      ],
    },
  ),
  d55: comparison(
    55,
    {
      view: [4, 35, 25, 15],
      duration: 6,
      decision: 47,
      cueAt: [35, 60],
      cones: [[25, 42.5]],
      sight: [[11, 62, 25, 42.5]],
      facing: [
        [0, -75],
        [26, 0],
        [62, 0],
        [90, 75],
        [100, 75],
      ],
    },
    {
      title: "Stop at the top",
      tracks: {
        G: stops(
          [0, 11.7, 40.2],
          [9, 11.7, 40.2],
          [36, 17, 42.5],
          [60, 17, 42.5],
          [94, 11.7, 44.8],
          [100, 11.7, 44.8],
        ),
      },
      beats: [
        "Lead the diagonal push with your eyes.",
        "Stop facing the high cone for one count.",
        "Look to the opposite post and back in gently.",
      ],
    },
    {
      title: "Rounding the turn",
      tracks: {
        G: [
          [0, 11.7, 40.2],
          [9, 11.7, 40.2],
          [25, 14, 41.5],
          [38, 15, 42.6],
          [47, 15.2, 43.4],
          [57, 15, 44],
          [78, 13.5, 44.6],
          [96, 11.7, 44.8],
          [100, 11.7, 44.8],
        ],
      },
      beats: [
        "G starts to cut the corner.",
        "The skates keep moving across the shooting line.",
        "G reaches the other post without ever getting set.",
      ],
    },
  ),
  d56: comparison(
    56,
    {
      view: [4, 35, 25, 15],
      duration: 6,
      decision: 53,
      cueAt: [23, 70],
      cones: [[25, 42.5]],
      guideLine: [
        [11, 42.5],
        [25, 42.5],
      ],
      calls: [
        { from: 4, to: 22, text: "Butterfly", corner: "top-left" },
        { from: 25, to: 55, text: "Rise", corner: "top-left" },
      ],
    },
    {
      title: "Stand on the same line",
      tracks: {
        G: stops(
          [0, 14, 42.5],
          [68, 14, 42.5],
          [91, 16, 42.5],
          [100, 16, 42.5],
        ),
      },
      beats: [
        "Start square and make a controlled drop.",
        "Bring a skate underneath you. Rise facing the cone.",
        "Move straight out and set.",
      ],
    },
    {
      title: "Twisting on the way up",
      tracks: {
        G: stops(
          [0, 14, 42.5],
          [24, 14, 42.5],
          [57, 14, 44],
          [68, 14, 44],
          [91, 16, 45],
          [100, 16, 45],
        ),
      },
      facing: [
        [0, 0],
        [24, 0],
        [57, 26],
        [100, 26],
      ],
      beats: [
        "G drops in the middle.",
        "The first step pulls the hips off line.",
        "The next C-cut carries G even farther away.",
      ],
    },
  ),
  d57: comparison(
    57,
    {
      view: [2, 26, 40, 24],
      duration: 6,
      decision: 49,
      cueAt: [29, 63],
      cones: [
        [20, 30],
        [26, 36],
      ],
      puckTrail: 35,
    },
    {
      title: "Finish toward the gate",
      tracks: {
        G: stops(
          [0, 17.5, 42.5],
          [64, 17.5, 42.5],
          [96, 14.8, 42.5],
          [100, 14.8, 42.5],
        ),
        p: [
          [0, 19, 43],
          [28, 19, 40],
          [38, 19.8, 39],
          [62, 23, 33],
          [90, 25, 29],
          [100, 25, 29],
        ],
      },
      beats: [
        "Shift the puck to the backhand.",
        "Sweep through the center of the gate.",
        "Recover your grip and return to the crease.",
      ],
    },
    {
      title: "Pulling the pass across",
      tracks: {
        G: stops(
          [0, 17.5, 42.5],
          [31, 17.5, 42.5],
          [57, 17.5, 40.7],
          [94, 14.8, 41],
          [100, 14.8, 41],
        ),
        p: [
          [0, 19, 43],
          [28, 19, 40],
          [38, 18, 39],
          [62, 17, 33],
          [90, 16.4, 29],
          [100, 16.4, 29],
        ],
      },
      beats: [
        "G starts with the same backhand grip.",
        "The blade sweeps sideways instead of toward the target.",
        "The puck misses on the near side.",
      ],
    },
  ),
  d58: comparison(
    58,
    {
      view: [3, 32, 35, 21],
      duration: 6,
      decision: 31,
      cueAt: [18, 46],
      tracks: {
        A: [34, 42.5],
        p: stops([0, 32, 42.5], [44, 32, 42.5], [73, 32, 38], [100, 32, 38]),
      },
      calls: [{ from: 13, to: 35, text: "A · Fake", corner: "top-right" }],
      sight: [
        [0, 44, 32, 42.5],
        [73, 100, 32, 38],
      ],
    },
    {
      title: "Wait for the puck",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [45, 17, 42.5],
          [77, 16.86, 41.24],
          [100, 16.86, 41.24],
        ),
      },
      facing: [
        [0, 0],
        [45, 0],
        [74, -12],
        [100, -12],
      ],
      beats: [
        "A moves the blade past the puck.",
        "Stay centered while the puck stays still.",
        "Follow the real pull with a short shuffle.",
      ],
    },
    {
      title: "Biting on the fake",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [12, 17, 42.5],
          [37, 16.8, 44.3],
          [53, 16.8, 44.3],
          [96, 16.86, 41.24],
          [100, 16.86, 41.24],
        ),
      },
      beats: [
        "G sees the moving blade.",
        "The first push leaves the stationary puck behind.",
        "G has to cross the middle to catch the real pull.",
      ],
    },
  ),
  d59: comparison(
    59,
    {
      view: [2, 26, 55, 33],
      duration: 8,
      decision: 45,
      cueAt: [30, 60],
      cones: [
        [37, 47],
        [24.2, 47],
      ],
      tracks: {
        A: stops(
          [0, 49, 42.5],
          [31, 37, 42.5],
          [61, 37, 42.5],
          [94, 24.2, 42.5],
          [100, 24.2, 42.5],
        ),
        p: stops(
          [0, 47, 42.5],
          [31, 35, 42.5],
          [61, 35, 42.5],
          [94, 22.2, 42.5],
          [100, 22.2, 42.5],
        ),
      },
    },
    {
      title: "Match the pause",
      tracks: {
        G: stops(
          [0, 20, 42.5],
          [32, 17.7, 42.5],
          [62, 17.7, 42.5],
          [96, 15, 42.5],
          [100, 15, 42.5],
        ),
      },
      beats: [
        "Back in as A approaches.",
        "Brake at the first pause. Keep your stick down.",
        "Start again with A and finish just inside the crease.",
      ],
    },
    {
      title: "Retreating through the pause",
      tracks: { G: stops([0, 20, 42.5], [83, 12, 42.5], [100, 12, 42.5]) },
      beats: [
        "G starts at the same depth.",
        "A stops but G keeps backing in.",
        "G is close to the goal line before A reaches the last marker.",
      ],
    },
  ),
  d60: comparison(
    60,
    {
      view: [2, 20, 50, 30],
      duration: 6,
      decision: 55,
      cueAt: [36, 71],
      cones: [
        [14, 31],
        [22, 31],
      ],
      tracks: { A: [40, 42.5] },
      puckTrail: 42,
    },
    {
      title: "Turn the blade a little",
      tracks: {
        G: stops(
          [0, 16, 42.5],
          [33, 16, 42.5],
          [53, 16, 41.9],
          [75, 14.7, 39.9],
          [100, 14.7, 39.9],
        ),
        p: [
          [0, 38, 42.5],
          [13, 38, 42.5],
          [49, 17.5, 41.5],
          [75, 18, 31],
          [94, 18.2, 26],
          [100, 18.2, 26],
        ],
      },
      facing: [
        [0, 0],
        [49, -4],
        [82, -61],
        [100, -61],
      ],
      beats: [
        "Meet A’s slow pass slightly off center.",
        "Angle the blade at contact and guide the puck wide.",
        "Follow it through the gate.",
      ],
    },
    {
      title: "Sending the puck back up the slot",
      tracks: {
        G: stops(
          [0, 16, 42.5],
          [33, 16, 42.5],
          [53, 16, 41.9],
          [100, 16, 41.9],
        ),
        p: [
          [0, 38, 42.5],
          [13, 38, 42.5],
          [49, 17.5, 41.5],
          [78, 28, 41.5],
          [100, 28, 41.5],
        ],
      },
      beats: [
        "A makes the same pass.",
        "G meets it with the blade facing straight up ice.",
        "The puck bounces back into the middle.",
      ],
    },
  ),
  d61: comparison(
    61,
    {
      view: [3, 29, 45, 27],
      duration: 6,
      decision: 55,
      cueAt: [38, 73],
      tracks: { A: [34, 42.5] },
      puckTrail: 24,
    },
    {
      title: "Follow the wide puck",
      tracks: {
        G: stops(
          [0, 15.5, 42.5],
          [34, 15.5, 42.5],
          [55, 15.5, 43.7],
          [83, 14, 45],
          [100, 14, 45],
        ),
        p: [
          [0, 32, 42.5],
          [11, 32, 42.5],
          [51, 17, 45.5],
          [91, 14, 52],
          [100, 14, 52],
        ],
      },
      calls: [{ from: 72, to: 97, text: "G · Wide", corner: "top-left" }],
      beats: [
        "A sends a soft feed outside the pads.",
        "The puck is beyond a comfortable cover. Turn the blade.",
        "Follow the puck and call it wide.",
      ],
    },
    {
      title: "Reaching across for a cover",
      tracks: {
        G: stops(
          [0, 15.5, 42.5],
          [34, 15.5, 42.5],
          [61, 16.8, 45],
          [100, 16.8, 45],
        ),
        p: [
          [0, 32, 42.5],
          [11, 32, 42.5],
          [51, 17, 45.5],
          [71, 17.3, 44.5],
          [100, 17.3, 44.5],
        ],
      },
      calls: [{ from: 74, to: 97, text: "G · Loose", corner: "top-left" }],
      beats: [
        "The feed travels wide again.",
        "G reaches across the pads and loses the puck at the glove edge.",
        "The puck is loose in front. Stop the rep.",
      ],
    },
  ),
  d62: comparison(
    62,
    {
      view: [3, 18, 50, 30],
      duration: 6,
      decision: 56,
      cueAt: [38, 70],
      tracks: { A: [21, 22] },
      puckTrail: 35,
      calls: [{ from: 14, to: 39, text: "G · Ready", corner: "bottom-right" }],
    },
    {
      title: "Keep the post sealed",
      tracks: {
        G: stops(
          [0, 11.8, 40.15],
          [67, 11.8, 40.15],
          [95, 12.3, 39.8],
          [100, 12.3, 39.8],
        ),
        p: [
          [0, 20, 24],
          [38, 20, 24],
          [54, 12.3, 39.4],
          [91, 17, 31],
          [100, 17, 31],
        ],
      },
      facing: [
        [0, -63],
        [100, -63],
      ],
      beats: [
        "Seal the post and call for a low shot.",
        "Stay against the post as the puck reaches the pad.",
        "Turn to the rebound. End the rep.",
      ],
    },
    {
      title: "Opening the post on release",
      tracks: {
        G: stops(
          [0, 11.8, 40.15],
          [38, 11.8, 40.15],
          [54, 12.1, 41.7],
          [100, 12.1, 41.7],
        ),
        p: [
          [0, 20, 24],
          [38, 20, 24],
          [54, 12.3, 39.4],
          [56, 11.2, 40.42],
          [100, 11.2, 40.42],
        ],
      },
      beats: [
        "G calls from a balanced stance.",
        "The near skate slides away as A releases.",
        "The puck reaches the gap inside the post.",
      ],
    },
  ),
  d63: comparison(
    63,
    {
      view: [1, 3, 75, 45],
      duration: 8,
      decision: 69,
      cueAt: [55, 79],
      tracks: { A: [32, 7] },
      puckTrail: 27,
      calls: [{ from: 38, to: 52, text: "G · Back", corner: "top-right" }],
    },
    {
      title: "Cushion the return",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [20, 17, 42.5],
          [35, 15, 42.5],
          [100, 15, 42.5],
        ),
        p: [
          [0, 18, 41],
          [9, 18, 41],
          [34, 31, 9],
          [51, 31, 9],
          [73, 16.5, 40.5],
          [79, 16.2, 41.2],
          [100, 16.2, 41.2],
        ],
      },
      beats: [
        "Send the pass and take a half step back.",
        "Call with your blade down. Give with the return.",
        "Keep the puck close and look up.",
      ],
    },
    {
      title: "Holding a stiff blade",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [20, 17, 42.5],
          [35, 15, 42.5],
          [90, 15, 42.5],
          [100, 16.7, 41],
        ),
        p: [
          [0, 18, 41],
          [9, 18, 41],
          [34, 31, 9],
          [51, 31, 9],
          [73, 16.5, 40.5],
          [95, 23, 37],
          [100, 23, 37],
        ],
      },
      beats: [
        "G starts with the same pass and call.",
        "The blade stays rigid when the return arrives.",
        "The puck skips out of reach.",
      ],
    },
  ),
  d64: comparison(
    64,
    {
      view: [1, 14, 95, 57],
      duration: 8,
      decision: 44,
      cueAt: [30, 59],
      tracks: {
        A: [32, 20.5],
        B: [32, 64.5],
        p: [
          [0, 31, 22],
          [12, 31, 22],
          [36, 31, 63],
          [59, 31, 63],
          [83, 31, 22],
          [100, 31, 22],
        ],
      },
      calls: [{ from: 44, to: 59, text: "G · Set", corner: "top-right" }],
      puckTrail: 30,
    },
    {
      title: "Stop before the return",
      tracks: {
        G: stops(
          [0, 15, 38.4],
          [12, 15, 38.4],
          [39, 15, 46.6],
          [59, 15, 46.6],
          [88, 15, 38.4],
          [100, 15, 38.4],
        ),
      },
      facing: [
        [0, -46],
        [12, -46],
        [38, 46],
        [59, 46],
        [86, -46],
        [100, -46],
      ],
      beats: [
        "Turn when A sends the pass.",
        "Stop square to B and call for the return.",
        "Brake again facing A.",
      ],
    },
    {
      title: "Drifting past the catch",
      tracks: {
        G: stops(
          [0, 15, 38.4],
          [12, 15, 38.4],
          [43, 15, 49],
          [56, 15, 46.6],
          [59, 15, 46.6],
          [94, 15, 36.5],
          [100, 15, 36.5],
        ),
      },
      calls: [{ from: 56, to: 59, text: "G · Set", corner: "top-right" }],
      beats: [
        "G loads a long push.",
        "G slides beyond B’s line and needs a correction before the call.",
        "The second push carries G past A’s line too.",
      ],
    },
  ),
  d65: comparison(
    65,
    {
      view: [0, 3, 75, 45],
      duration: 7,
      decision: 61,
      cueAt: [37, 73],
      tracks: {
        A: [11, 10],
        B: [62, 13],
        p: [
          [0, 12, 12],
          [12, 12, 12],
          [51, 60, 14],
          [100, 60, 14],
        ],
      },
      puckTrail: 38,
      sight: [[52, 100, 60, 14]],
      facing: [
        [0, -88],
        [12, -88],
        [50, -30],
        [100, -30],
      ],
    },
    {
      title: "Gain depth on the high pass",
      tracks: {
        G: stops(
          [0, 11.8, 40.2],
          [12, 11.8, 40.2],
          [53, 16, 39.59],
          [72, 16, 39.59],
          [96, 11.8, 40.2],
          [100, 11.8, 40.2],
        ),
      },
      beats: [
        "A moves the puck up the wall.",
        "Turn and push out on B’s angle.",
        "Check depth with B and return to the post.",
      ],
    },
    {
      title: "Turning in place",
      tracks: {
        G: stops(
          [0, 11.8, 40.2],
          [12, 11.8, 40.2],
          [53, 12.4, 40.6],
          [72, 12.4, 40.6],
          [96, 11.8, 40.2],
          [100, 11.8, 40.2],
        ),
      },
      beats: [
        "G watches the pass up the boards.",
        "The shoulders turn but the near skate barely leaves the post.",
        "B can see open net on the far side.",
      ],
    },
  ),
  d66: comparison(
    66,
    {
      view: [1, 21.5, 70, 42],
      duration: 6,
      decision: 57,
      cueAt: [30, 75],
      tracks: {
        A: [50, 41],
        B: stops([0, 32, 28], [100, 32, 57]),
        p: stops(
          [0, 48, 42.5],
          [43, 48, 42.5],
          [58, 48, 38.4],
          [100, 48, 38.4],
        ),
      },
      sight: [
        [0, 42, 48, 42.5],
        [59, 100, 48, 38.4],
      ],
    },
    {
      title: "Find the puck again",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [46, 17, 42.5],
          [74, 17, 41.84],
          [100, 17, 41.84],
        ),
      },
      calls: [{ from: 59, to: 81, text: "G · Left", corner: "bottom-right" }],
      beats: [
        "B crosses well above the crease.",
        "Look past the screen as A moves the puck.",
        "Call the side and adjust to the new line.",
      ],
    },
    {
      title: "Moving with the screen",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [33, 17, 42.5],
          [76, 16.6, 45.7],
          [100, 16.6, 45.7],
        ),
      },
      beats: [
        "G sees B enter the lane.",
        "The skates follow the screen as A pulls the other way.",
        "G is still off line when B clears.",
      ],
    },
  ),
  d67: comparison(
    67,
    {
      view: [1, 14, 95, 57],
      duration: 7,
      decision: 34,
      cueAt: [21, 49],
      cones: [
        [21, 65],
        [35, 65],
      ],
      tracks: {
        A: [22, 21],
        B: [35, 62.5],
        p: [
          [0, 22, 23],
          [49, 22, 23],
          [78, 33, 61],
          [100, 33, 61],
        ],
      },
      calls: [{ from: 21, to: 36, text: "G · High", corner: "top-right" }],
      puckTrail: 36,
    },
    {
      title: "Check and come back",
      tracks: {
        G: stops(
          [0, 13.6, 37.89],
          [50, 13.6, 37.89],
          [84, 15.2, 46.03],
          [100, 15.2, 46.03],
        ),
      },
      facing: [
        [0, -61],
        [15, -61],
        [23, 40],
        [35, -61],
        [49, -61],
        [77, 40],
        [100, 40],
      ],
      beats: [
        "Find B while A holds the puck.",
        "Call the high target. Look back to A and hold the near angle.",
        "Turn and push only after the pass leaves.",
      ],
    },
    {
      title: "Leaving before the pass",
      tracks: {
        G: stops(
          [0, 13.6, 37.89],
          [21, 13.6, 37.89],
          [47, 15, 43],
          [82, 15.2, 46.03],
          [100, 15.2, 46.03],
        ),
      },
      beats: [
        "G spots the receiver.",
        "G starts across while A still has the puck.",
        "The short side was open before the pass.",
      ],
    },
  ),
  d68: comparison(
    68,
    {
      view: [1, 14, 95, 57],
      duration: 10,
      decision: 69,
      cueAt: [50, 80],
      tracks: { A: [37, 21], B: [37, 64] },
      puckTrail: 28,
      calls: [
        { from: 34, to: 46, text: "G · Back", corner: "top-right" },
        { from: 75, to: 85, text: "G · Ready", corner: "top-right" },
      ],
    },
    {
      title: "Set twice before the shot",
      tracks: {
        G: stops(
          [0, 15, 39.25],
          [8, 15, 39.25],
          [31, 15, 45.75],
          [45, 15, 45.75],
          [69, 15, 39.25],
          [100, 15, 39.25],
        ),
        p: [
          [0, 35, 23],
          [8, 35, 23],
          [29, 35, 62],
          [45, 35, 62],
          [65, 35, 23],
          [83, 35, 23],
          [96, 16, 38.44],
          [100, 16, 38.44],
        ],
      },
      facing: [
        [0, -39],
        [8, -39],
        [31, 39],
        [45, 39],
        [69, -39],
        [100, -39],
      ],
      beats: [
        "Set to B and call for the pass back.",
        "Brake on A’s line while A traps the return.",
        "Call “ready” for one low shot and follow it in.",
      ],
    },
    {
      title: "Losing the second stop",
      tracks: {
        G: stops(
          [0, 15, 39.25],
          [8, 15, 39.25],
          [31, 15, 45.75],
          [45, 15, 45.75],
          [78, 15, 36.2],
          [97, 15, 39.25],
          [100, 15, 39.25],
        ),
        p: [
          [0, 35, 23],
          [8, 35, 23],
          [29, 35, 62],
          [45, 35, 62],
          [65, 35, 23],
          [100, 35, 23],
        ],
      },
      calls: [
        { from: 34, to: 46, text: "G · Back", corner: "top-right" },
        { from: 70, to: 99, text: "A · Hold", corner: "top-right" },
      ],
      beats: [
        "G stops for the first catch.",
        "The return push takes G past A’s angle.",
        "A waits. No shot without a new call.",
      ],
    },
  ),
  d69: comparison(
    69,
    {
      view: [0, 0, 142, 85],
      duration: 7,
      decision: 49,
      cueAt: [34, 69],
      tracks: { A: [34, 8], B: [34, 77] },
      puckTrail: 37,
      calls: [{ from: 39, to: 63, text: "B · Here", corner: "bottom-right" }],
    },
    {
      title: "Pass to the open blade",
      tracks: {
        G: stops(
          [0, 17, 42.5],
          [70, 17, 42.5],
          [95, 15, 42.5],
          [100, 15, 42.5],
        ),
        p: [
          [0, 33, 10],
          [9, 33, 10],
          [35, 18, 41],
          [54, 18, 43],
          [88, 33, 75],
          [100, 33, 75],
        ],
      },
      facing: [
        [0, -65],
        [35, -65],
        [53, 65],
        [70, 65],
        [96, 0],
        [100, 0],
      ],
      beats: [
        "Cushion A’s feed in front of the pads.",
        "Look across as B calls with the blade down.",
        "Pass flat to B and reset.",
      ],
    },
    {
      title: "Looking only at the passer",
      tracks: {
        G: stops([0, 17, 42.5], [33, 17, 42.5], [58, 17, 41], [100, 17, 41]),
        p: [
          [0, 33, 10],
          [9, 33, 10],
          [35, 18, 41],
          [63, 18, 40],
          [100, 18, 40],
        ],
      },
      facing: [
        [0, -65],
        [100, -65],
      ],
      beats: [
        "A feeds and lifts the blade.",
        "G stays turned toward the closed side.",
        "The pass never reaches B. Hold the puck and reset.",
      ],
    },
  ),
};
