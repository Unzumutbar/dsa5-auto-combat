import {hasCombatValues, parseManeuverEffect, parseSkillList, toVariant, type ManeuverEffectKeys} from "../rules/maneuver-effect";
import type {ManeuverSnapshot} from "../types/snapshot";

const WUCHTSCHLAG = /wuchtschlag|forceful blow/i;
const FINTE = /^finte\b|^feint\b/i;

/** DSA5 SpecialabilityData.COMBAT_SKILL_TYPES: which subcategories are actively chosen maneuvers. */
const BASIC_SUBCATEGORIES = new Set([0, 8]);
const SPECIAL_SUBCATEGORIES = new Set([1, 6]);

/**
 * Reads the combat maneuvers an actor can choose in the DSA5 attack dialog: basic and special
 * maneuvers (incl. combat styles counting as such) with an effect on AT, TP or the defense malus,
 * or with active effects of their own. Effect texts are parsed with the client's localized keys,
 * exactly like DSA5 does.
 */
export class ManeuversAdapter {
  static keys(): ManeuverEffectKeys {
    return {
      at: game.i18n.localize("LocalizedAbilityModifiers.at"),
      tp: game.i18n.localize("LocalizedAbilityModifiers.tp"),
      dm: game.i18n.localize("LocalizedAbilityModifiers.dm")
    };
  }

  static list(actor: any): ManeuverSnapshot[] {
    const keys = this.keys();
    const allWords = [game.i18n.localize("LocalizedIDs.all"), "alle", "all"];
    const result: ManeuverSnapshot[] = [];
    for (const item of actor.items) {
      if (item.type !== "specialability" || item.system?.category?.value !== "Combat") continue;
      const sub = Number(item.system?.category?.sub);
      const category = BASIC_SUBCATEGORIES.has(sub) ? "basic" : SPECIAL_SUBCATEGORIES.has(sub) ? "special" : null;
      if (!category) continue;
      const effect = item.system?.effect ?? {};
      const primary = String(effect.value ?? "").trim();
      if (!primary) continue;
      if (!hasCombatValues(parseManeuverEffect(primary, keys)) && !(item.effects?.size > 0)) continue;
      const texts = [primary, String(effect.value2 ?? "").trim(), String(effect.value3 ?? "").trim()].filter(Boolean);
      const name = String(item.name ?? "");
      const kind = WUCHTSCHLAG.test(name) ? "wuchtschlag" : FINTE.test(name) ? "finte" : "other";
      const step = Number(item.system?.step?.value);
      const maxStep = texts.length > 1 && item.system?.step?.canNotMultiply ? 1 : Number.isFinite(step) && step > 0 ? step : 1;
      result.push({
        itemId: item.id, name, kind, maxStep, category,
        skills: parseSkillList(String(item.system?.list?.value ?? ""), allWords),
        variants: texts.map(text => toVariant(text, keys))
      });
    }
    return result;
  }
}
