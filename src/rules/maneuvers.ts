import type {ManeuverSnapshot, ManeuverVariant, WeaponSnapshot} from "../types/snapshot";
import {maneuverFitsWeapon} from "./maneuver-effect";
import {attackOdds} from "./odds";

/**
 * Modifier in the shape DSA5's attack dialog produces for an active maneuver
 * (Itemdsa5.getSpecAbModifiers): `value` and `dmmalus` are already multiplied by the step, while
 * `damageBonus` stays per step because DiceDSA5 multiplies it with `step` when evaluating damage.
 */
export interface ManeuverModifier {
  name: string;
  value: number;
  damageBonus?: number | string;
  dmmalus?: number;
  step: number;
  ref: {id: string};
  selected: true;
  [key: string]: unknown;
}

export type ManeuverCategory = "basic" | "special";

/** A maneuver as planned for one attack. */
export interface PlannedManeuver {
  itemId: string;
  name: string;
  step: number;
  /** Effect variant index (0 = A, 1 = B, 2 = C). */
  variant: number;
  category: ManeuverCategory;
  modifier: ManeuverModifier;
}

/** GM choice from the preview card. */
export interface ManeuverPick {
  itemId: string;
  step: number;
  variant?: number;
}

export interface ManeuverChoice extends PlannedManeuver {
  kind: ManeuverSnapshot["kind"];
  /** Expected damage with the maneuver, for the card. */
  expectedDamage: number;
}

export interface ManeuverInput {
  /** Attack value of the chosen weapon. */
  at: number;
  /** Best defense value the target can muster (parry or dodge). */
  targetDefense: number;
  maneuvers: ManeuverSnapshot[];
  useManeuvers: boolean;
  /** Average damage of the weapon before armor; defaults to a one-handed weapon (1W6+3). */
  avgDamage?: number;
  armor?: number;
  defenseCount?: number;
  /** Only maneuvers usable with this weapon are considered. */
  weapon?: Pick<WeaponSnapshot, "combatSkill">;
}

/** A maneuver must raise the expected damage by at least this factor to be worth the risk. */
export const MANEUVER_GAIN_FACTOR = 1.05;

/** Fallback values when the snapshot carries no parsed effect (tests, unreadable items). */
const DEFAULT_VARIANTS: Record<ManeuverSnapshot["kind"], ManeuverVariant> = {
  wuchtschlag: {text: "-2 AT, +2 TP", at: -2, tp: 2, dm: 0},
  finte: {text: "-1 AT, -1 VM", at: -1, tp: 0, dm: -1},
  other: {text: "", at: 0, tp: 0, dm: 0}
};

export function categoryOf(maneuver: ManeuverSnapshot): ManeuverCategory {
  return maneuver.category ?? "basic";
}

export function variantsOf(maneuver: ManeuverSnapshot): ManeuverVariant[] {
  return maneuver.variants && maneuver.variants.length > 0 ? maneuver.variants : [DEFAULT_VARIANTS[maneuver.kind]];
}

export function variantOf(maneuver: ManeuverSnapshot, index = 0): ManeuverVariant {
  const variants = variantsOf(maneuver);
  return variants[Math.min(Math.max(0, index), variants.length - 1)]!;
}

/** Builds the planned maneuver (modifier in DSA5's dialog shape) for one step and variant. */
export function planManeuver(maneuver: ManeuverSnapshot, step: number, variantIndex = 0): PlannedManeuver {
  const clamped = Math.min(Math.max(1, Math.round(step)), Math.max(1, maneuver.maxStep));
  const variant = variantOf(maneuver, variantIndex);
  const index = variantsOf(maneuver).indexOf(variant);
  const modifier: ManeuverModifier = {name: maneuver.name, value: (variant.at ?? 0) * clamped, step: clamped, ref: {id: maneuver.itemId}, selected: true};
  if (variant.tp) modifier.damageBonus = variant.tp;
  if (variant.dm) modifier.dmmalus = variant.dm * clamped;
  return {itemId: maneuver.itemId, name: maneuver.name, step: clamped, variant: index, category: categoryOf(maneuver), modifier};
}

/** Combined effect of the planned maneuvers on attack, the defender's value and damage. */
export function maneuverEffect(planned: PlannedManeuver[] | undefined): {at: number; defense: number; damage: number} {
  let at = 0;
  let defense = 0;
  let damage = 0;
  for (const m of planned ?? []) {
    at += m.modifier.value;
    defense += m.modifier.dmmalus ?? 0;
    const tp = Number(m.modifier.damageBonus);
    if (Number.isFinite(tp)) damage += tp * m.step;
  }
  return {at, defense, damage};
}

/** Maneuvers usable with the weapon, optionally restricted to one category. */
export function applicableManeuvers(maneuvers: ManeuverSnapshot[], weapon: Pick<WeaponSnapshot, "combatSkill"> | undefined, category?: ManeuverCategory): ManeuverSnapshot[] {
  return maneuvers.filter(m => (!weapon || maneuverFitsWeapon(m, weapon)) && (!category || categoryOf(m) === category));
}

/** Resolves a GM pick against the maneuvers the weapon allows; null when the maneuver is not usable. */
export function resolvePick(maneuvers: ManeuverSnapshot[], weapon: Pick<WeaponSnapshot, "combatSkill"> | undefined, pick: ManeuverPick, category: ManeuverCategory): PlannedManeuver | null {
  const maneuver = applicableManeuvers(maneuvers, weapon, category).find(m => m.itemId === pick.itemId);
  return maneuver ? planManeuver(maneuver, pick.step, pick.variant ?? 0) : null;
}

/**
 * Automatic choice: the basic maneuver step with the highest expected damage against this defender and
 * armor (Wuchtschlag against armor, Finte against strong defenders, Präziser Schuss for shooters).
 * Special maneuvers are never chosen automatically; most of them have conditions the planner cannot
 * judge. Without a clear gain the plain attack stays.
 */
export function chooseManeuver(input: ManeuverInput): ManeuverChoice | null {
  if (!input.useManeuvers) return null;
  const avgDamage = input.avgDamage ?? 6.5;
  const armor = input.armor ?? 0;
  const defenseCount = input.defenseCount ?? 0;
  const odds = (attack: number, defense: number, damageBonus: number) => attackOdds({attack, defense, defenseCount, avgDamage, damageBonus, armor}).expectedDamage;
  const baseline = odds(input.at, input.targetDefense, 0);
  let best: ManeuverChoice | null = null;
  for (const maneuver of applicableManeuvers(input.maneuvers, input.weapon, "basic")) {
    const variant = variantOf(maneuver, 0);
    if (variant.at === null || variant.tp === null || variant.dm === null) continue;
    if (variant.at >= 0 && variant.tp <= 0 && variant.dm >= 0) continue;
    for (let step = 1; step <= maneuver.maxStep; step++) {
      const attack = input.at + variant.at * step;
      if (attack < 1) break;
      const expectedDamage = odds(attack, input.targetDefense + variant.dm * step, variant.tp * step);
      if (expectedDamage < baseline * MANEUVER_GAIN_FACTOR) continue;
      if (best && expectedDamage <= best.expectedDamage) continue;
      best = {...planManeuver(maneuver, step, 0), kind: maneuver.kind, expectedDamage};
    }
  }
  return best;
}

export function romanStep(step: number): string {
  return ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"][step] ?? String(step);
}

export function variantLetter(variant: number): string {
  return ["A", "B", "C"][variant] ?? String(variant + 1);
}

/** Display label, e.g. "Wuchtschlag II" or "Klingensturm (B)". */
export function maneuverLabel(m: {name: string; step: number; variant?: number}, maxStep = 2, variantCount = 1): string {
  const step = maxStep > 1 ? ` ${romanStep(m.step)}` : "";
  const variant = variantCount > 1 ? ` (${variantLetter(m.variant ?? 0)})` : "";
  return `${m.name}${step}${variant}`;
}
