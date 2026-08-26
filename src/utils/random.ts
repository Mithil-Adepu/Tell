/**
 * A tiny seeded pseudo-random number generator (mulberry32).
 * We use a seed, not Math.random(), so the exact same dataset can be
 * regenerated on demand — useful for re-testing and for a live demo
 * where you want the same "story" to play out reliably.
 */
export function makeRng(seed: number) {
  let a = seed >>> 0;
  return function rng(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Rng = ReturnType<typeof makeRng>;

/** Uniform random float in [min, max). */
export function uniform(rng: Rng, min: number, max: number): number {
  return min + rng() * (max - min);
}

/** Uniform random integer in [min, max] inclusive. */
export function uniformInt(rng: Rng, min: number, max: number): number {
  return Math.floor(uniform(rng, min, max + 1));
}

/**
 * Gaussian (normal) sample via the Box-Muller transform.
 * This is the one piece of "real math" in the generator: it's how we produce
 * amounts that cluster around a mean with realistic spread, instead of
 * uniformly random numbers that wouldn't look like real spending behavior.
 */
export function gaussian(rng: Rng, mean: number, std: number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng(); // avoid log(0)
  while (v === 0) v = rng();
  const z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  return mean + z * std;
}

/** A gaussian sample, clamped to never go below a floor (amounts can't be negative). */
export function gaussianPositive(rng: Rng, mean: number, std: number, floor = 1): number {
  return Math.max(floor, gaussian(rng, mean, std));
}

/** Pick one item from `items` according to parallel `weights` (need not be pre-normalized). */
export function weightedChoice<T>(rng: Rng, items: T[], weights: number[]): T {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}
