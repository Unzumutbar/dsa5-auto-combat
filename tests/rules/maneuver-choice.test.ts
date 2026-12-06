import {describe, expect, it} from "vitest";
import {sanitizeConstraints} from "../../src/rules/constraints";
import {maneuverFitsWeapon, parseManeuverEffect, parseSkillList, toVariant} from "../../src/rules/maneuver-effect";
import {chooseManeuver, maneuverEffect, planManeuver} from "../../src/rules/maneuvers";
import {planTurn} from "../../src/rules/planner";
import type {Action} from "../../src/types/plan";
import type {ManeuverSnapshot} from "../../src/types/snapshot";
import {combatant, snapshot, weapon} from "../fixtures";
import {FakeSquareGrid} from "./fake-grid";

const keys = {at: "at", tp: "tp", dm: "vm"};
const pc = {isPlayerOwned: true, disposition: "friendly" as const};
const SWORDS = ["schwerter", "hiebwaffen"];

const wuchtschlag: ManeuverSnapshot = {itemId: "ws", name: "Wuchtschlag", kind: "wuchtschlag", maxStep: 2, category: "basic", skills: SWORDS, variants: [toVariant("-2 AT,+2 TP", keys)]};
const finte: ManeuverSnapshot = {itemId: "fi", name: "Finte", kind: "finte", maxStep: 2, category: "basic", skills: SWORDS, variants: [toVariant("-1 AT, -2 VM", keys)]};
const klingensturm: ManeuverSnapshot = {itemId: "ks", name: "Klingensturm", kind: "other", maxStep: 1, category: "special", skills: SWORDS, variants: [toVariant("-2 AT, -1 TP", keys), toVariant("-4 AT, -2 TP", keys)]};
const praeziser: ManeuverSnapshot = {itemId: "ps", name: "Präziser Schuss/Wurf", kind: "other", maxStep: 1, category: "basic", skills: ["bögen", "armbrüste"], variants: [toVariant("-2 AT,+2 TP", keys)]};
const sword = weapon({itemId: "sword", name: "Langschwert", at: 16, combatSkill: "Schwerter", damage: "1d6+4"});
const bow = weapon({itemId: "bow", name: "Kurzbogen", kind: "ranged", at: 15, pa: 0, rangeBands: [10, 50, 80], ammoLeft: 20, combatSkill: "Bögen", damage: "1d6+4"});

const attacks = (actions: Action[]) => actions.filter(a => a.type === "meleeAttack" || a.type === "rangedAttack") as Extract<Action, {type: "meleeAttack" | "rangedAttack"}>[];

describe("maneuver effects like DSA5 parses them", () => {
  it("parses localized effect texts and keeps formulas as text", () => {
    expect(parseManeuverEffect("-2 AT,+2 TP", keys)).toEqual({at: ["-2"], tp: ["+2"], dm: []});
    expect(parseManeuverEffect("-1 AT, -2 VM", keys)).toEqual({at: ["-1"], tp: [], dm: ["-2"]});
    expect(parseManeuverEffect("Sinnesschärfe 2", keys)).toEqual({at: [], tp: [], dm: []});
    expect(toVariant("+2+GS/2 TP, -2 AT", keys)).toMatchObject({at: -2, tp: null, dm: 0});
    // English keys are ignored in a German client, exactly as DSA5 does.
    expect(toVariant("-2 AT, +2 DP", keys)).toMatchObject({at: -2, tp: 0});
  });

  it("filters by combat skill and treats 'alle' as every weapon", () => {
    expect(parseSkillList("Dolche, Fechtwaffen (Rapier), Schwerter", ["alle"])).toEqual(["dolche", "fechtwaffen", "schwerter"]);
    expect(parseSkillList("alle", ["alle"])).toEqual([]);
    expect(maneuverFitsWeapon(wuchtschlag, sword)).toBe(true);
    expect(maneuverFitsWeapon(wuchtschlag, bow)).toBe(false);
    expect(maneuverFitsWeapon({skills: []}, bow)).toBe(true);
    expect(maneuverFitsWeapon(wuchtschlag, {combatSkill: ""})).toBe(false);
  });

  it("builds modifiers in DSA5's dialog shape: AT and VM per step multiplied, TP per step", () => {
    const planned = planManeuver(wuchtschlag, 2);
    expect(planned.modifier).toMatchObject({value: -4, damageBonus: 2, step: 2, ref: {id: "ws"}});
    expect(maneuverEffect([planned])).toEqual({at: -4, defense: 0, damage: 4});
    expect(planManeuver(finte, 2).modifier).toMatchObject({value: -2, dmmalus: -4, step: 2});
    expect(planManeuver(klingensturm, 3, 1)).toMatchObject({step: 1, variant: 1, modifier: {value: -4, damageBonus: -2}});
  });

  it("auto-picks only basic maneuvers that fit the weapon", () => {
    expect(chooseManeuver({at: 16, targetDefense: 8, maneuvers: [wuchtschlag, klingensturm], useManeuvers: true, weapon: sword})).toMatchObject({itemId: "ws"});
    expect(chooseManeuver({at: 16, targetDefense: 8, maneuvers: [wuchtschlag], useManeuvers: true, weapon: bow})).toBeNull();
    expect(chooseManeuver({at: 16, targetDefense: 8, maneuvers: [klingensturm], useManeuvers: true, weapon: sword})).toBeNull();
    expect(chooseManeuver({at: 15, targetDefense: 4, maneuvers: [praeziser], useManeuvers: true, weapon: bow})).toMatchObject({itemId: "ps", step: 1});
  });
});

describe("GM maneuver choice", () => {
  const arena = (weapons = [sword], maneuvers = [wuchtschlag, finte, klingensturm]) => {
    const self = combatant({tokenId: "A", pos: {i: 0, j: 0}, footprint: [{i: 0, j: 0}], weapons, maneuvers, actionCount: 2});
    const foe = combatant({tokenId: "B", ...pc, pos: {i: 0, j: 1}, footprint: [{i: 0, j: 1}], dodge: 6, weapons: [weapon({pa: 8})]});
    return {snap: snapshot([self, foe]), grid: new FakeSquareGrid({map: ["AB"]})};
  };

  it("sanitizes picks", () => {
    expect(sanitizeConstraints({maneuver: null})).toEqual({maneuver: null});
    expect(sanitizeConstraints({maneuver: {itemId: "fi", step: "2"}, specialManeuver: {itemId: "ks", step: 1, variant: 7}})).toEqual({maneuver: {itemId: "fi", step: 2, variant: 0}, specialManeuver: {itemId: "ks", step: 1, variant: 2}});
    expect(sanitizeConstraints({maneuver: {itemId: "", step: 1}, specialManeuver: null})).toEqual({});
  });

  it("forces a basic maneuver and step on every attack and updates the odds", () => {
    const {snap, grid} = arena();
    const auto = planTurn(snap, "A", {graph: grid});
    // With DSA5's real Finte (-2 VM per step) the expected-damage choice is Finte II here.
    expect(attacks(auto.actions)[0]!.maneuvers?.[0]).toMatchObject({itemId: "fi", step: 2});
    const forced = planTurn(snap, "A", {graph: grid, constraints: {maneuver: {itemId: "ws", step: 1}}});
    const list = attacks(forced.actions);
    expect(list).toHaveLength(2);
    expect(list.every(a => a.maneuvers?.length === 1 && a.maneuvers[0]!.itemId === "ws" && a.maneuvers[0]!.step === 1)).toBe(true);
    expect(list[0]!.odds!.hitChance).toBeCloseTo(0.7 * (1 - 0.4), 3);
    expect(forced.explanation.some(e => e.key === "Explain.Constraint.maneuver")).toBe(true);
  });

  it("suppresses maneuvers on request and adds a special maneuver with its variant", () => {
    const {snap, grid} = arena();
    const none = planTurn(snap, "A", {graph: grid, constraints: {maneuver: null}});
    expect(attacks(none.actions).every(a => !a.maneuvers)).toBe(true);
    const combo = planTurn(snap, "A", {graph: grid, constraints: {maneuver: {itemId: "ws", step: 1}, specialManeuver: {itemId: "ks", step: 1, variant: 1}}});
    const first = attacks(combo.actions)[0]!;
    expect(first.maneuvers?.map(m => `${m.itemId}:${m.step}:${m.variant}`)).toEqual(["ws:1:0", "ks:1:1"]);
    expect(maneuverEffect(first.maneuvers)).toEqual({at: -6, defense: 0, damage: 0});
  });

  it("warns when the picked maneuver does not fit the weapon", () => {
    const {snap, grid} = arena([bow], [wuchtschlag]);
    const far = {...snap, adjacent: {A: {B: false}, B: {A: false}}, distances: {A: {B: 20}, B: {A: 20}}};
    const plan = planTurn(far, "A", {graph: new FakeSquareGrid({map: ["A....B"]}), constraints: {maneuver: {itemId: "ws", step: 1}}});
    expect(attacks(plan.actions).every(a => !a.maneuvers)).toBe(true);
    expect(plan.warnings.some(w => w.key === "Explain.Constraint.maneuverUnmet")).toBe(true);
  });
});
