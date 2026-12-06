import type {ManeuverSnapshot, ManeuverVariant, WeaponSnapshot} from "../types/snapshot";

/** Localized effect keys as DSA5 uses them in special-ability effect texts (de: "at", "tp", "vm"). */
export interface ManeuverEffectKeys {
  at: string;
  tp: string;
  dm: string;
}

/** Raw effect values per key, exactly as DSA5's ModifierCalculator.parseEffect collects them. */
export interface ParsedManeuverEffect {
  at: string[];
  tp: string[];
  dm: string[];
}

const VALUE = /^[*=]?[+-]?[\d(]/;

/**
 * Mirrors DSA5's ModifierCalculator.parseEffect for the three combat keys: the text is split at "," or
 * ";", every part must be "<value> <key>", and the value must start numerically (formulas like
 * "+2+GS/2" are kept as text). Unknown keys are ignored.
 */
export function parseManeuverEffect(text: string, keys: ManeuverEffectKeys): ParsedManeuverEffect {
  const result: ParsedManeuverEffect = {at: [], tp: [], dm: []};
  const lookup: Record<string, keyof ParsedManeuverEffect> = {
    [keys.at.toLowerCase()]: "at",
    [keys.tp.toLowerCase()]: "tp",
    [keys.dm.toLowerCase()]: "dm"
  };
  for (const raw of String(text ?? "").split(/[,;]/)) {
    const parts = raw.replace(/\s+/g, " ").trim().split(" ");
    if (parts.length !== 2) continue;
    const [value, key] = parts as [string, string];
    const target = lookup[key.toLowerCase()];
    if (target && VALUE.test(value)) result[target].push(value);
  }
  return result;
}

/** Sum of plain numbers; null as soon as one value is a formula or multiplier. */
export function sumNumeric(values: string[]): number | null {
  let sum = 0;
  for (const value of values) {
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    sum += n;
  }
  return sum;
}

export function toVariant(text: string, keys: ManeuverEffectKeys): ManeuverVariant {
  const parsed = parseManeuverEffect(text, keys);
  return {text, at: sumNumeric(parsed.at), tp: sumNumeric(parsed.tp), dm: sumNumeric(parsed.dm)};
}

/** True when the effect changes attack, damage or the defense malus (what DSA5 offers in the attack dialog). */
export function hasCombatValues(parsed: ParsedManeuverEffect): boolean {
  const nonZero = (values: string[]) => values.some(v => Number(v) !== 0 || !Number.isFinite(Number(v)));
  return nonZero(parsed.at) || nonZero(parsed.tp) || nonZero(parsed.dm);
}

export function normalizeSkill(name: string): string {
  return String(name ?? "").trim().toLowerCase().replace(/ \([a-z äüöß]*\)/i, "");
}

/** Combat skills of a special ability ("list" field); an empty result means "every weapon". */
export function parseSkillList(list: string, allWords: string[]): string[] {
  const all = new Set(allWords.map(normalizeSkill));
  const skills = String(list ?? "").split(/;|,/).map(normalizeSkill).filter(Boolean);
  return skills.some(s => all.has(s)) ? [] : skills;
}

/** Can the maneuver be used with this weapon (combat skill listed, or the maneuver works with all)? */
export function maneuverFitsWeapon(maneuver: Pick<ManeuverSnapshot, "skills">, weapon: Pick<WeaponSnapshot, "combatSkill">): boolean {
  if (!maneuver.skills || maneuver.skills.length === 0) return true;
  const skill = normalizeSkill(weapon.combatSkill ?? "");
  return skill !== "" && maneuver.skills.includes(skill);
}
