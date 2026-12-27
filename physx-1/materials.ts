/** What things are made of decides how heavy they are, how they slide and bounce, and how much energy it takes to break them. */
export interface Material {
  /** kg per cubic metre. Hollow building parts use less than the solid value. */
  density: number; friction: number; restitution: number;
  /** Joules needed to break one kilogram: compared with the real energy of each impact. */
  toughness: number;
  /** Resistance to being punched through, relative to concrete. */
  strength: number;
}
export const MATERIALS = {
  concrete: { density: 950, friction: 0.85, restitution: 0.05, toughness: 34, strength: 1 },
  brick: { density: 900, friction: 0.88, restitution: 0.05, toughness: 24, strength: 0.72 },
  asphalt: { density: 1000, friction: 0.95, restitution: 0.04, toughness: 40, strength: 1.1 },
  wood: { density: 300, friction: 0.6, restitution: 0.2, toughness: 60, strength: 0.22 },
  metal: { density: 700, friction: 0.45, restitution: 0.18, toughness: 900, strength: 0.8 },
  glass: { density: 950, friction: 0.35, restitution: 0.05, toughness: 5, strength: 0.6 },
  dirt: { density: 800, friction: 1, restitution: 0, toughness: 8, strength: 0.5 },
  flesh: { density: 985, friction: 0.8, restitution: 0.03, toughness: 1e9, strength: 1 },
} satisfies Record<string, Material>;
export type MaterialName = keyof typeof MATERIALS;

/** How many times a piece should halve when it takes this much energy: 0 means it survives. */
export function breakup(m: Material, mass: number, energy: number, max = 3) {
  const k = energy / (mass * m.toughness + 1e-6);
  return k < 1 ? 0 : Math.min(max, 1 + Math.floor(Math.log2(k)));
}
/** Radius of the hole an impact punches: grows with the cube root of energy, like a crater. */
export const breachRadius = (m: Material, energy: number, scale = 0.033, max = 8.5) => clampR(scale * Math.cbrt(energy / m.strength), max);
const clampR = (v: number, max: number) => (v < 0 ? 0 : v > max ? max : v);
