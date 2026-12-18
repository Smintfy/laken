// Distances are in art pixels. The side walk moves a planted boot back two pixels per pose.
const STEP_MS = 75;
const STEP_PX = 2;
const END = 320;
const CROSS_MS = 2 * END / STEP_PX * STEP_MS;
const TURN_MS = 900;
const HALF_LOOP = CROSS_MS + TURN_MS;

/** Start in the market. At either end the camera comes to rest as the walker continues on foot. */
export function townAt(elapsed: number, width: number) {
  const time = (elapsed + CROSS_MS / 2) % (2 * HALF_LOOP);
  const leg = time % HALF_LOOP;
  const direction = time < HALF_LOOP ? 1 : -1;
  const distance = Math.min(leg, CROSS_MS) * STEP_PX / STEP_MS;
  const x = direction * (distance - END);

  // Follow one-to-one until the last stretch. Quadratic easing takes camera speed to zero
  // at the street's edge. Leave room for the walker to move ahead on narrow screens.
  const limit = Math.min(END - 24, (768 - width) / 2);
  const ease = 2 * (END - limit);
  const intoTurn = Math.max(0, Math.abs(x) - (END - ease));
  const offset = Math.sign(x) * intoTurn ** 2 / (2 * ease);
  const camera = x - offset;
  return {
    street: -camera,
    horizon: -camera / 4,
    walker: offset,
    facing: leg >= CROSS_MS ? "front" : direction > 0 ? "right" : "left",
    frame: Math.floor(Math.min(leg, CROSS_MS) / STEP_MS) % 8,
  };
}
