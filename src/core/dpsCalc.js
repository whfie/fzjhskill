// 秒伤计算页 - 计算引擎
// 公式口径：腾讯文档「计算(隐脉版)」第 28 行表头 / 第 29–180 行公式。
// 神兵参数：按 weaponSpecials.json.gz 的 formula 结合人物参数动态求值（内部映射，需求 7/12）。
import {
  PART_FACTOR,
  WEIGHT,
  NO_WEIGHT_SPEED,
  weightSpeedRate,
  getWeaponBaseDamage,
  PASSIVE_RESULT_SLOT,
  DAMAGE_EFFECT_CODES,
  SELF_SPEED_CODES,
  FINAL_ATK_ARG1,
  IGNORED_DEBUFF_CODES,
  DEBUFF_ARG1_MAP,
  STUN_CODES,
  NPC_FAMILIES,
  NPC_IDS,
  FORGOTTEN_DEF_OVERRIDE,
  INNER_SKILL_LEVEL,
  FRAME_MS,
  NEED_DELETE_ID,
  NEED_DELETE_FAMILY,
  YIDAOLIU_WEAPONS,
  OFFHAND_DAMAGE_FACTOR,
  OFFHAND_QIMAX_FACTOR,
  DEFAULT_OFFHAND,
  QUANJIAO_BASE_DAMAGE,
  NO_WEAPON_DAMAGE,
  QUANJIAO_COMBO_BONUS,
  TILI_MAX,
  isQuanJiaoSkill,
  getQuanJiaoBranchKey,
  getQuanJiaoBranchLabel,
  isDotDamageEffect,
  FIXED_GLOBALS,
} from "../data/dpsConstants.js";
import {
  getWeaponType, getElementName, WEAPON_TYPES, METHOD_WEAPON_PREFIXES,
} from "../data/mappings.js";

/* ==================== 公式求值 ==================== */

// weaponSpecials.formula 与 activeZhao.Effect.arg2 里混用驼峰/全小写变量名，
// 且 math.floor / ^ 需转成 JS 可执行的写法。用白名单变量 + new Function 求值。
export const FORMULA_VAR_NAMES = [
  "currStr", "currDex", "currCon", "CN", "YD1", "RD1", "wdamage", "dam", "atkSpeed",
  "currstr", "currdex", "currcon", "wyindu", "wrendu",
  // 拳脚特性公式：谙技值与槽位 z 参数（character.json 的 specialEffect[1..]）
  // avgqiatk 只出现在「定身」类效果里，按现口径定身不参与计算，默认置 0 避免公式抛错
  "currjqdamage", "jqdamage", "z1", "z2", "z3", "z4", "avgqiatk",
];

export function makeFormulaVars(atk, globals, atkSpeed = 0, weaponBase = globals.baseWeaponDamage, extra = {}) {
  const currStr = atk.innateStr + atk.basicQuanJiao / 10;
  const currDex = atk.innateDex + atk.basicQinggong / 10;
  const CN = globals.CN;
  // 锥形硬度 / 韧性不再由界面输入，固定取默认值直接参与神兵特性公式求值。
  const YD1 = FIXED_GLOBALS.hardness;
  const RD1 = FIXED_GLOBALS.toughness;
  // wdamage / dam 取「该神兵」的基础武器伤害（九节鞭/杆子鞭 410、长枪 420，其余全局值）
  const wdamage = weaponBase;
  return {
    currStr, currDex, currCon: 0, CN, YD1, RD1, wdamage, dam: wdamage, atkSpeed,
    currstr: currStr, currdex: currDex, currcon: 0, wyindu: YD1, wrendu: RD1,
    currjqdamage: 0, jqdamage: 0, z1: 0, z2: 0, z3: 0, z4: 0, avgqiatk: 0,
    ...extra,
  };
}

export function evalExpr(expr, vars) {
  if (expr == null || expr === "") return 0;
  if (typeof expr === "number") return Number.isFinite(expr) ? expr : 0;
  let src = String(expr).trim();
  if (!src) return 0;
  // 纯数字（含负号、小数、科学计数）
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(src)) return Number(src);
  src = src.replace(/\bmath\.floor\b/gi, "Math.floor");
  src = src.replace(/\bmath\.abs\b/gi, "Math.abs");
  // 特性 arg2 里会直接写 min(...) / max(...)（如杆子鞭「空响」）。
  // 负向后顾避免把已有的 Math.min / Math.max 重复替换。
  src = src.replace(/(?<![\w.])min\(/g, "Math.min(");
  src = src.replace(/(?<![\w.])max\(/g, "Math.max(");
  src = src.replace(/\^/g, "**");
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(...FORMULA_VAR_NAMES, `"use strict"; return (${src});`);
    const v = fn(...FORMULA_VAR_NAMES.map((n) => vars[n]));
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/* ==================== 派生上下文 ==================== */

/**
 * 由人物参数派生出表格第 3 / 10 / 14–26 行的中间量。
 * 需求 5：这些量不进模板，随人物参数自动重算。
 */
export function deriveContext(atk, def, globals, opts = {}) {
  // 攻击方
  const effectiveArmStrength = atk.innateStr + atk.basicQuanJiao / 20; // F3
  const totalStr = atk.innateStr + atk.basicQuanJiao / 10;
  const prepSkillLevel = atk.skillLevel + atk.baseSkillLevel / 2; // G3
  const characterExp = Math.pow(atk.level + 4, 3) / 10 + 1; // H3
  const effectiveDex = atk.innateDex + atk.basicQinggong / 20; // G24
  const totalDex = atk.innateDex + atk.basicQinggong / 10;

  // 有效根骨 / 内力上限：与「平均气血攻击」预设弹窗同口径，内功等级固定 1100
  const effectiveCon = atk.innateCon + INNER_SKILL_LEVEL / 20;
  const maxNeili =
    11000 *
      (2 + 0.01 * effectiveCon + 0.003 * effectiveArmStrength + 0.003 * effectiveDex) +
    atk.neiliAttr;

  // 防守方
  const defExp = Math.pow(def.level + 4, 3) / 10 + 1;
  const defEffectiveDex = def.innateDex + def.basicQinggong / 20;
  const defExpTerm = Math.pow(defExp, 0.4);

  // 体力恢复速度 K10
  const baseRestore = Math.min(
    ((effectiveDex + 550) * (atk.atkSpdFactor + 80)) / 1140,
    150,
  );

  // 网络延迟：RTT 帧数 = ceil(网络延迟 / 33.333)，负值按 0 处理。
  // 等效体力法下会把这 Δf 帧折算成额外体力消耗 ΔL = Δf × 回气速度 / 40。
  const rttMs = Math.max(0, num(globals.rttMs));
  const rttFrames = Math.ceil(rttMs / FRAME_MS);

  // 实战隐脉 T10
  const battleMeridian = 1 + (atk.atkMeridian - def.defMeridian) * 0.8 * 0.0001;

  // 招架力 L14 / 闪避力 L15 / 战斗招架 L17 / 战斗闪避 L18
  const parryPower = ((def.parryLevel + def.basicParry / 2) * 15 * def.parryFactor) / 200;
  const dodgePower =
    ((def.qinggongLevel + def.basicQinggong / 2) * 0.012 * def.dodgeFactor +
      10 +
      0.2 * Math.sqrt(defExp)) *
    (1.6 + 0.01 * defEffectiveDex);
  const battleParry = parryPower * (1 + def.parryBonus);
  const battleDodge = dodgePower * (1 + def.dodgeBonus);

  // 面板防御力：多段公式合并为一段，取表格 F10 的主防御项（J26 防御系数），
  // 末尾的硬编码 +600 +1400 改由「平均气血攻击」弹窗同款的两个经脉参数提供。
  //   基础防御 = (5 × (招架等级 + 基本招架/2) × 防御系数 / 120 + 人物经验^0.4 + 10) × (1.35 + 有效身法/200)
  //   面板防御力 = 基础防御 × (1 + 经脉天赋防御加成/100) + 经脉属性防御加成
  // 其中「基本招架/2」即参考弹窗里的常数 550，「人物经验^0.4」取防守方自己的人物经验。
  const dexTerm = 1.35 + defEffectiveDex / 200;
  const talDef = num(def.meridianTalDef);
  const attrDef = num(def.meridianAttrDef);
  const forgotten = !!opts.forgotten;
  const baseDefenseOf = (d) =>
    ((5 * (d.parryLevel + d.basicParry / 2) * d.defFactor) / 120 + defExpTerm + 10) * dexTerm;
  // 被遗忘只覆盖防御系数/招架等级，且只作用于本公式；招架力等仍用原始参数。
  const effectiveDef = forgotten ? { ...def, ...FORGOTTEN_DEF_OVERRIDE } : def;
  const baseDefense = baseDefenseOf(effectiveDef);
  const baseDefenseOriginal = forgotten ? baseDefenseOf(def) : baseDefense;
  // 与参考弹窗一致：被遗忘时基础防御用遗忘值，天赋加成按「遗忘前」的基础值折算后加上。
  // 拳脚特性防御加成：防守方参数区的下拉框（掌 / 掌+腿），与经脉属性防御加成同为加数
  const qjDefBonus = num(opts.quanjiaoDefBonus);
  const panelDefense = forgotten
    ? baseDefense + (baseDefenseOriginal * talDef) / 100 + attrDef + qjDefBonus
    : baseDefense * (1 + talDef / 100) + attrDef + qjDefBonus;

  return {
    effectiveArmStrength,
    totalStr,
    prepSkillLevel,
    characterExp,
    effectiveDex,
    totalDex,
    defExp,
    defEffectiveDex,
    baseRestore,
    rttMs,
    rttFrames,
    battleMeridian,
    parryPower,
    dodgePower,
    battleParry,
    battleDodge,
    panelDefense,
    // 面板防御力的中间量：供「当前派生量」公式说明弹窗展示代入过程
    defExpTerm,
    dexTerm,
    baseDefense,
    baseDefenseOriginal,
    talDef,
    attrDef,
    forgotten,
    effectiveDef,
    protect: def.protect,
    hitBonus: atk.hitBonus,
    powerValue: atk.powerValue,
    maxNeili,
    effectiveCon,
    neiliAttr: atk.neiliAttr,
    innerSkillLevel: INNER_SKILL_LEVEL,
    meridianTalAtk: atk.meridianTalAtk,
    meridianAtk: atk.meridianAtk,
    meridianDam: atk.meridianDam,
    baseWeaponDamage: globals.baseWeaponDamage,
    partFactorBase: globals.partFactor,
    weights: { ...WEIGHT, ...(globals.weights || {}) },
    // 供按神兵求特性公式时覆盖 wdamage / dam
    atk,
    def,
    globals,
    vars: makeFormulaVars(atk, globals),
  };
}

/* ==================== 神兵特性内部映射 ==================== */

/**
 * 按神兵中文名把 weaponSpecials 的 3 条特性归位到本页计算通道。
 * 需求 2/7/12：不照抄表格第 3/5 行硬编码值，改用特性公式 + 人物参数动态求值；
 * 映射只做内部，不暴露到界面。
 */
export function buildWeaponSpecMap(weaponSpecialsData, activeZhaoData, ctx) {
  const effects = activeZhaoData?.Effect || {};
  const grouped = new Map();
  for (const sp of Object.values(weaponSpecialsData || {})) {
    const name = sp.weapontype;
    if (!name) continue;
    if (!grouped.has(name)) grouped.set(name, []);
    grouped.get(name).push(sp);
  }

  const out = {};
  // 拳脚类（含「无」）没有神兵特性，但仍使用通用基础武器伤害
  out[""] = emptySpec(ctx);
  out["拳脚"] = emptySpec(ctx);
  out["指爪"] = emptySpec(ctx);
  out["掌腿"] = emptySpec(ctx);

  for (const [name, list] of grouped) {
    // 每个神兵用各自的基础武器伤害求特性公式（需求 6.2 / 6.3：九节鞭/杆子鞭 410、长枪 420）
    const weaponBase = getWeaponBaseDamage(name, ctx.globals);
    const spec = emptySpec(ctx, weaponBase);
    // 公式里的 wdamage / dam 也随神兵变化，而不是全表固定 460
    const vars = makeFormulaVars(ctx.atk, ctx.globals, 0, weaponBase);
    for (const sp of list) {
      const ct = Number(sp.conditiontype);
      const code = String(sp.specialnumber || "");
      let prob = 1;
      // 每条特性都留档（含未参与计算的），计算详情弹窗据此完整列出并标数值
      const record = (channel, value, opts = {}) => {
        spec.allSpecs.push({
          id: `${name}::${code}::${spec.allSpecs.length}`,
          source: name, name: sp.name || code, code, ct,
          channel, value: num(value),
          probability: ct === 0 ? 1 : clamp(num(opts.probability ?? prob), 0, 1),
          duration: num(opts.duration),
          coverage: ct === 0 ? 1 : (opts.coverage ?? null),
          effect: opts.effect ?? (ct === 0 ? num(value) : null),
          used: opts.used !== false,
          note: opts.note || sp.specialdsc || "",
          formula: String(sp.formula || ""),
        });
      };

      if (ct === 0) {
        const slot = PASSIVE_RESULT_SLOT[code];
        const v = evalExpr(sp.formula, vars);
        if (!slot) {
          record("不参与计算", v, { used: false, note: sp.specialdsc || "按口径忽略" });
          continue; // DODGE / PARRY / DDDF1 不参与本页输出
        }
        if (slot === "weaponDamage") spec.weaponDamage = spec.weaponBase + v;
        else if (slot === "addPanelAtk") spec.addPanelAtk += v;
        else if (slot === "addHit") spec.addHit += v;
        record(
          slot === "weaponDamage" ? "面板伤害" : slot === "addPanelAtk" ? "面板攻击" : "命中力",
          v, { effect: v },
        );
        continue;
      }

      // conditiontype ≠ 0：formula 是触发概率，Effect.arg2 是效果值/幅度
      prob = clamp(evalExpr(sp.formula, vars), 0, 1);
      const eff = effects[code] || {};
      const arg1 = String(eff.arg1 || "");
      const arg2 = eff.arg2;
      const duration = num(eff.duration);
      const isNumericArg2 =
        typeof arg2 === "number" ||
        (typeof arg2 === "string" && /^-?\d+(\.\d+)?$/.test(String(arg2).trim()));
      const magnitude = isNumericArg2 ? Math.abs(num(arg2)) : Math.abs(evalExpr(arg2, vars));

      // 恢复气血类（血饮 XXSB1 / 阵勇 XXSB2）：arg1=qi、作用于自己、效果值为正。
      // 按附伤同通道折算成「每次攻击期望回血」，但只在对比弹窗计入秒伤，主表不变。
      const healRaw = isNumericArg2 ? num(arg2) : evalExpr(arg2, vars);
      const signed = isNumericArg2 ? num(arg2) : evalExpr(arg2, vars);
      if (eff.arg1 === "qi" && eff.target === "自己" && healRaw > 0) {
        spec.healPerHit += prob * magnitude;
        spec.healSources.push({
          name: sp.name || code, code, probability: prob, magnitude,
        });
        record("恢复气血", magnitude, { probability: prob, duration, effect: prob * magnitude, note: "仅对比弹窗折算秒伤" });
      } else if (isDotDamageEffect(eff)) {
        // 持续类伤害（流血）：不吃最终伤害乘区 / 隐脉等任何伤害加成，单独加在总伤之外
        const sourceId = `${name}::${code}::${spec.allSpecs.length}`;
        spec.addDotDam += prob * magnitude;
        spec.dotSources.push({
          sourceId, name: sp.name || code, code, probability: prob, magnitude, duration,
        });
        record("持续伤害", magnitude, { probability: prob, duration, effect: prob * magnitude, note: "乘区外，不吃任何伤害加成" });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
        spec.specialLabels.push(`${sp.name || code} 持续伤害 ${(prob * magnitude).toFixed(1)}`);
      } else if (DAMAGE_EFFECT_CODES.includes(code)) {
        // 附伤（Q 列）：打桩口径按触发概率折算期望，随最终伤害乘区一起放大
        spec.addTrueDam += prob * magnitude;
        record("即时附伤", magnitude, { probability: prob, duration, effect: prob * magnitude });
        spec.specialLabels.push(`${sp.name || code} 附伤 ${(prob * magnitude).toFixed(1)}`);
      } else if (SELF_SPEED_CODES.includes(code)) {
        // 增加自身攻速：与重量档位叠加（表格 R10 / O10 / P10）。
        // 原始幅度留存，覆盖率按行求出后再折算（见 applyCoverage）。
        spec.speedInc += magnitude;
        const sourceId = `${name}::${code}::${spec.allSpecs.length}`;
        spec.speedSources.push({ sourceId, code, probability: prob, duration: duration || 4, magnitude });
        record("自身攻速", magnitude, { probability: prob, duration, effect: magnitude });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
        spec.specialLabels.push(`${sp.name || code} 加速 +${magnitude.toFixed(4)}`);
      } else if (STUN_CODES[code]) {
        const sourceId = `${name}::${code}::${spec.allSpecs.length}`;
        const effDuration = duration || STUN_CODES[code];
        spec.debuffs.push({
          code, sourceId, name: eff.name || "晕迷", kind: "stun", label: "晕迷",
          arg1, duration: effDuration, probability: prob, magnitude: 0, signed: 0,
        });
        record("晕迷", 0, { probability: prob, duration: effDuration, note: "合并概率后算等效降攻速" });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
      } else if (arg1 === "内省" || arg1 === "neili") {
        // 影响耗内速度：内省按节省比例×泊松覆盖率；回内按回内量×命中率（在 calcRow 折算）
        const sourceId = `${name}::${code}::${spec.allSpecs.length}`;
        const kind = arg1 === "内省" ? "save" : "restore";
        spec.neiliSources.push({
          sourceId, code, kind, name: sp.name || code,
          probability: prob, duration: duration || 4, magnitude,
        });
        record(kind === "save" ? "节省内力" : "回复内力", magnitude, {
          probability: prob, duration: duration || 4,
          note: sp.specialdsc || "折算到耗内速度",
        });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
      } else if (IGNORED_DEBUFF_CODES.includes(code)) {
        // 截脉 / 定身：按确认不参与计算，但仍在详情里列出并标明数值
        record("不参与计算", magnitude, { probability: prob, duration, used: false, note: "按确认不参与计算" });
      } else if (arg1 === "qiAtkFactor" && String(eff.target) === "自己") {
        // 提升自身气血攻击能力：与降防、左右互搏同属一个最终伤害乘区，加算
        const dir = signed >= 0 ? 1 : -1;
        const sourceId = `${name}::${code}::${spec.allSpecs.length}`;
        spec.multSources.push({
          sourceId, code, name: sp.name || code, kind: "qiAtk",
          label: dir > 0 ? "提升自身气血攻击" : "降低自身气血攻击",
          probability: prob, duration: duration || 4, magnitude: Math.abs(signed),
          signed: dir * Math.abs(signed), dir,
        });
        record("最终伤害乘区 · 自身气血攻击", Math.abs(signed), {
          probability: prob, duration, effect: dir * Math.abs(signed),
        });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
        spec.finalAtkFactor += dir * Math.abs(signed);
        spec.specialLabels.push(`${sp.name || code} 气血攻击乘区 ${dir > 0 ? "+" : "-"}${Math.abs(signed).toFixed(4)}`);
      } else if (DEBUFF_ARG1_MAP[arg1]) {
        const map = DEBUFF_ARG1_MAP[arg1];
        const sourceId = `${name}::${code}::${spec.allSpecs.length}`;
        spec.debuffs.push({
          code, sourceId, name: eff.name || map.label, kind: map.kind, label: map.label,
          arg1, target: eff.target, duration, probability: prob, magnitude, signed,
        });
        const isDefMult = FINAL_ATK_ARG1.includes(arg1) && signed < 0 && String(eff.target) !== "自己";
        if (isDefMult) {
          spec.multSources.push({
            sourceId, code, name: eff.name || map.label, kind: "def", label: map.label,
            probability: prob, duration: duration || 4, magnitude: Math.abs(signed), signed, dir: 1,
          });
          spec.finalAtkFactor += Math.abs(signed);
        }
        record(
          isDefMult ? "最终伤害乘区 · 降对方防御" : map.label,
          magnitude,
          { probability: prob, duration, effect: magnitude },
        );
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
      } else {
        // HNSB / XXSB / NXSB / MPJSB / ZJDX 等：不影响本页输出，但仍在详情里列出
        record("不参与计算", magnitude, { probability: prob, duration, used: false, note: sp.specialdsc || "按口径忽略" });
      }
    }
    out[name] = spec;
  }
  return out;
}

/**
 * 合并主手 / 副手两套拳脚分支特性（按确认：六个槽位全部生效，同分支也叠加两次）。
 * 结构与 emptySpec 一致，便于直接复用覆盖率与对比链路。
 */
export function mergeSpecs(a, b, ctx) {
  if (!a && !b) return null;
  if (!a) return b;
  if (!b) return a;
  const out = emptySpec(ctx);
  out.addPanelAtk = num(a.addPanelAtk) + num(b.addPanelAtk);
  out.addHit = num(a.addHit) + num(b.addHit);
  out.addTrueDam = num(a.addTrueDam) + num(b.addTrueDam);
  out.addDotDam = num(a.addDotDam) + num(b.addDotDam);
  out.speedInc = num(a.speedInc) + num(b.speedInc);
  // 同一乘区的所有来源加算，不再取 max
  out.finalAtkFactor = num(a.finalAtkFactor) + num(b.finalAtkFactor);
  out.healPerHit = num(a.healPerHit) + num(b.healPerHit);
  out.weaponDamage = Math.max(num(a.weaponDamage), num(b.weaponDamage));
  for (const key of ["debuffs", "speedSources", "multSources", "dotSources", "neiliSources", "specialLabels", "healSources"]) {
    out[key] = [...(a[key] || []), ...(b[key] || [])];
  }
  // 主副手可能选到同一分支的同一槽特性，来源标注主/副手以免详情里看起来是重复行
  out.allSpecs = [
    ...(a.allSpecs || []).map((s) => ({ ...s, source: `主手 · ${s.source}` })),
    ...(b.allSpecs || []).map((s) => ({ ...s, source: `副手 · ${s.source}` })),
  ];
  return out;
}

export function emptySpec(ctx, weaponBase = ctx.baseWeaponDamage) {
  return {
    weaponBase,
    weaponDamage: weaponBase,
    addPanelAtk: 0,
    addHit: 0,
    addTrueDam: 0,
    // 持续类伤害（流血）：不吃任何伤害加成，单独加在乘区之外
    addDotDam: 0,
    speedInc: 0,
    // 最终伤害乘区的原始加数和（降防 / 自身气血攻击 / 拳脚固定互搏另在 calcRow 加）
    finalAtkFactor: 0,
    debuffs: [],
    // 覆盖率折算所需的原始来源（按行求 λ 后用泊松覆盖率逐条打折）
    speedSources: [],
    multSources: [],
    dotSources: [],
    // 影响耗内速度的特性：内省（节省比例 × 泊松覆盖率）/ 回内（回内量 × 命中率）
    neiliSources: [],
    // 全部配置的神兵 / 拳脚特性（含未参与计算的），供计算详情弹窗完整列出
    allSpecs: [],
    specialLabels: [],
    // 恢复气血类特性：每次攻击期望回血 = Σ 触发概率 × 回血量。
    // 不进主表单次总伤；calcCompare 里按出手频率 × 命中率折算为秒伤，只加在「对比后」。
    healPerHit: 0,
    healSources: [],
  };
}

/* ==================== 神兵特性覆盖率（泊松） ==================== */

/**
 * 覆盖率 u = 1 − exp(−λD)，λ = 触发概率 × 每秒出手次数 × 命中率。
 * 每秒出手次数 f = 回体速度 / 含 RTT 的有效出手消耗，与表格秒伤同源。
 * probe 是一次 calcRow 的结果，提供该行当前的 restore / effCostTili / hitRate；
 * 因为「加速 → f → 覆盖率 → 加速」互为因果，buildAllRows 会迭代一次收敛。
 */
export function computeCoverage(spec, probe) {
  const f = probe.effCostTili > 0 ? probe.restore / probe.effCostTili : 0;
  const hit = clamp(num(probe.hitRate), 0, 1);
  const uOf = (src) => {
    const lam = clamp(num(src.probability), 0, 1) * f * hit;
    const D = Math.max(0, num(src.duration) || 4);
    return clamp(1 - Math.exp(-lam * D), 0, 1);
  };
  const byCode = {};
  for (const d of spec.debuffs) byCode[d.code] = uOf(d);
  const speed = {};
  for (const s of spec.speedSources || []) speed[s.code] = uOf(s);
  // 持续伤害按状态覆盖率折算（用户确认口径：效果值 × 迭代后覆盖率 × 触发概率）
  const dot = (spec.dotSources || []).map((s) => uOf(s));
  // 内省按泊松覆盖率折算；回内不走覆盖率（在 calcRow 里按命中率折算）
  const neili = (spec.neiliSources || []).map((s) => (s.kind === "save" ? uOf(s) : 1));
  // 乘区来源可能有多个同名 code（主手 / 副手分支），按数组下标逐条保留覆盖率
  const mult = (spec.multSources || []).map((s) => uOf(s));
  return { f, hit, byCode, speed, dot, neili, mult };
}

/**
 * 按覆盖率把原始 spec 折算成「该行专用」副本：
 *  - 自身加速   Σ 幅度×覆盖率
 *  - 最终伤害乘区 Σ(降防 / 提升自身气血攻击 的幅度×覆盖率)，全部加算，只算一次
 *  - 其余减益   幅度×覆盖率，对比弹窗直接使用折算后的幅度
 *  - 附伤       保持「触发概率×效果值」（每次攻击的期望伤害，不是持续状态）
 *  - 持续伤害   不进乘区，单独加在总伤之外
 */
export function applyCoverage(spec, cov) {
  const out = {
    ...spec,
    // allSpecs 必须逐条克隆：同一个神兵 spec 会被多行武学共用，
    // 直接改原对象会让详情里显示「最后一行」的覆盖率。
    allSpecs: (spec.allSpecs || []).map((s) => ({ ...s })),
    debuffs: spec.debuffs.map((d) => ({
      ...d,
      magnitude: d.magnitude * (cov.byCode[d.code] ?? 1),
      coverage: cov.byCode[d.code] ?? 1,
    })),
    coverageInfo: { f: cov.f, hit: cov.hit },
  };
  if (spec.speedSources?.length) {
    out.speedSources = spec.speedSources.map((s, i) => ({
      ...s,
      coverage: cov.speed[s.code] ?? 1,
      effectiveMagnitude: s.magnitude * (cov.speed[s.code] ?? 1),
    }));
    out.speedInc = out.speedSources.reduce((sum, s) => sum + s.effectiveMagnitude, 0);
  }
  if (spec.dotSources?.length) {
    out.dotSources = spec.dotSources.map((s, i) => ({
      ...s,
      coverage: cov.dot[i] ?? 1,
      // 用户确认口径：仅持续伤害额外再乘触发概率（覆盖率本身已含概率，按确认保留）
      effectiveMagnitude:
        num(s.magnitude) * (cov.dot[i] ?? 1) * clamp(num(s.probability), 0, 1),
    }));
    out.addDotDam = out.dotSources.reduce((sum, s) => sum + s.effectiveMagnitude, 0);
  }
  if (spec.neiliSources?.length) {
    out.neiliSources = spec.neiliSources.map((s, i) => ({
      ...s,
      coverage: cov.neili[i] ?? 1,
      effectiveMagnitude: num(s.magnitude) * (cov.neili[i] ?? 1),
    }));
  }
  if (spec.multSources?.length) {
    out.multSources = spec.multSources.map((s, i) => ({
      ...s,
      coverage: cov.mult[i] ?? 1,
      effectiveMagnitude: s.magnitude * (cov.mult[i] ?? 1) * (s.dir ?? 1),
    }));
    out.finalAtkFactor = out.multSources.reduce((sum, s) => sum + s.effectiveMagnitude, 0);
  }
  // 把逐条折算后的覆盖率 / 贡献回填到「全部特性」留档，详情弹窗据此展示，避免重复行
  if (out.allSpecs?.length) {
    const folded = new Map();
    for (const key of ["debuffs", "speedSources", "dotSources", "neiliSources", "multSources"]) {
      // 用已折算的 out 副本，raw spec 上没有 coverage / effectiveMagnitude
      for (const s of out[key] || []) if (s.sourceId) folded.set(s.sourceId, s);
    }
    for (const a of out.allSpecs) {
      const s = folded.get(a.id);
      if (s) {
        if (s.coverage != null) a.coverage = s.coverage;
        if (s.effectiveMagnitude != null) a.effect = s.effectiveMagnitude;
      }
      // 覆盖率用本轮最终攻速重算，不能沿用上一轮写进 allSpecs 的旧值：
      // 加速特性会迭代抬高出招频率，持续伤害 / 恢复气血 / 忽略项都要吃到这个结果。
      if (Number(a.ct) !== 0) {
        const lam = clamp(num(a.probability), 0, 1) * cov.f * cov.hit;
        const D = Math.max(0, num(a.duration) || 4);
        a.coverage = clamp(1 - Math.exp(-lam * D), 0, 1);
      }
      if (a.effect == null) a.effect = num(a.value) * num(a.coverage);
    }
  }
  return out;
}

/* ==================== 武学系数 ==================== */

/**
 * B~F 取 skill.json，G~K 取 skillAuto.json 全部招式的算术平均（不按等级筛选，需求 7）。
 * avgDuration 拆成前摇 / 后摇分别求平均。
 */
export function getSkillCoefs(skill, skillAutoData) {
  const passive = skillAutoData?.[skill.id];
  const arr = passive ? Object.values(passive) : [];
  const n = arr.length || 1;
  let sumAtk = 0, sumDam = 0, sumHit = 0, sumPre = 0, sumAft = 0;
  for (const s of arr) {
    sumAtk += num(s.atk);
    sumDam += num(s.dam);
    sumHit += num(s.hitRate);
    sumPre += num(s.preDuration);
    sumAft += num(s.aftDuration);
  }
  // 按确认改为完整精度：不再按 getPassiveStats 的口径保留 2 位小数
  const mean = (v) => v / n;
  return {
    atk: num(skill.atk),
    damRate: num(skill.damRate),
    hitRate: num(skill.hitRate),
    powerAtkRate: num(skill.powerAtkRate),
    powerDamRate: num(skill.powerDamRate),
    avgAtk: mean(sumAtk),
    avgDam: mean(sumDam),
    avgHitRate: mean(sumHit),
    avgPre: mean(sumPre),
    avgAft: mean(sumAft),
    count: arr.length,
  };
}

/**
 * 副手拳脚的招式明细与均值：副手只贡献「招式平均攻击系数」「招式平均伤害系数」。
 * 供派生量卡片、公式弹窗以及每个拳脚行的主副手合并计算共用。
 */
export function getOffhandInfo(offId, skillData, skillAutoData) {
  const skill = skillData?.skills?.[offId];
  const moves = Object.values(skillAutoData?.[offId] || {});
  const n = moves.length || 1;
  let sumAtk = 0;
  let sumDam = 0;
  const list = moves.map((m, i) => {
    const atk = num(m.atk);
    const dam = num(m.dam);
    sumAtk += atk;
    sumDam += dam;
    return { index: i + 1, atk, dam };
  });
  return {
    id: offId,
    name: skill?.name || offId,
    family: skill?.familyList || "",
    count: moves.length,
    moves: list,
    sumAtk,
    sumDam,
    avgAtk: sumAtk / n,
    avgDam: sumDam / n,
  };
}

/* ==================== 神兵展开与过滤 ==================== */

export function getWeaponsForSkill(id, skill) {
  // 装备展开只看「装备」字段 weapontype，与「武学类型」的拳脚判定互不影响。
  if (id === "yidaoliu") {
    // 沿用参考工程对一刀流的 10 种神兵补丁（它的 methods 是剑法/刀法，不属于拳脚）
    return YIDAOLIU_WEAPONS.map((t) => getWeaponType(t));
  }
  const wt = skill?.weapontype;
  if (wt == null || wt === 0 || wt === "0" || wt === "") {
    // 没有配置装备类型时，按 methods 所属武学类型展开该分类的全部神兵（一刀流的通用版）。
    // 内功 / 轻功 / 招架 / 拳脚没有对应神兵，仍留空。
    const prefixes = new Set(
      String(skill?.methods || "")
        .split(",")
        .map((m) => METHOD_WEAPON_PREFIXES[m.trim()])
        .filter(Boolean),
    );
    if (prefixes.size) {
      return Object.keys(WEAPON_TYPES)
        .filter((key) => prefixes.has(key.replace(/\d+$/, "")))
        .map((key) => getWeaponType(key));
    }
    return [""];
  }
  return String(wt)
    .split(",")
    .map((t) => getWeaponType(t.trim()))
    .filter(Boolean);
}

export function collectSkills(skillData, showNpc) {
  const out = [];
  for (const [id, skill] of Object.entries(skillData?.skills || {})) {
    if (NEED_DELETE_ID.includes(id)) continue;
    const family = skill.familyList || "";
    if (NEED_DELETE_FAMILY.includes(family)) continue;
    const isNpc = NPC_FAMILIES.includes(family) || NPC_IDS.includes(id);
    if (isNpc && !showNpc) continue;
    out.push({ id, skill, family, isNpc });
  }
  return out;
}

/* ==================== 整行计算链 ==================== */

const DEFAULT_MODS = Object.freeze({
  panelDefenseMul: 1,
  battleParryMul: 1,
  battleDodgeMul: 1,
  restoreMul: 1,
  panelAtkMul: 1,
  hitPowerMul: 1,
  // 对方减攻 / 降气血伤害能力：作为对方最终伤害乘区的加算负项（不是面板攻击乘数）
  finalAtkDelta: 0,
});

/**
 * 计算一条「武学 × 神兵」记录。返回表格 16 列 + 对比所需的中间量。
 */
export function calcRow({ id, skill, family, isNpc, weapon, weaponDisplay, spec, coefs, ctx, globals, mods = DEFAULT_MODS, isQuanJiao = false, trace = null }) {
  // 双击详情弹窗才传入 trace；常规全表计算不产生任何额外字符串开销
  const tn = (v, d = 4) => Number.isFinite(v)
    ? Number(v.toFixed(d)).toLocaleString("en-US", { maximumFractionDigits: d })
    : "—";
  const note = (key, label, formula, expr, value, digits = 4) => {
    if (trace) trace.push({ key, label, formula, expr, value, digits });
  };
  const partFactor = PART_FACTOR[id] ?? globals.partFactor;
  const weaponName = weapon || "";
  const isNoSpeed = !weaponName || NO_WEIGHT_SPEED.includes(weaponName);

  // 伤害属性：与「武学查询」页同源，字段 skill.autoZhaoAtkDamageClass 经 getElementName 映射为中文名。
  // 原始数据里部分武学没有该字段，保持与查询页一致留空（表格显示「—」）。
  const damageClass = skill.autoZhaoAtkDamageClass;
  const damageAttr = damageClass == null || damageClass === "" ? "" : String(getElementName(damageClass));

  // 重量档位（需求 8：拳脚与暗器不加速也不减速）
  const { rate: weightRate, tier: weightTier } = isNoSpeed
    ? { rate: 0, tier: "拳脚 / 暗器不加速不减速" }
    : weightSpeedRate(ctx.effectiveArmStrength, ctx.weights[weaponName] || 9999);

  // 加速倍率 = 1 + 重量档位 + 神兵特性加速（需求：两者叠加）
  const speedMult = 1 + weightRate + spec.speedInc;
  const restore = ctx.baseRestore * speedMult * mods.restoreMul;
  if (trace) note(
    "restore", "回气速度",
    "MIN((有效身法 + 550) × (攻速系数 + 80) / 1140, 150) × (1 + 重量加速档位 + 神兵/拳脚特性加速)",
    `${tn(ctx.baseRestore)} × (1 ${weightRate >= 0 ? "+" : "−"} ${tn(Math.abs(weightRate))} ${spec.speedInc >= 0 ? "+" : "−"} ${tn(Math.abs(spec.speedInc))}) = ${tn(restore)}`,
    restore, 0,
  );

  // L 每次攻击消耗体力值
  const avgDuration = coefs.avgPre + coefs.avgAft;
  const costTili = (avgDuration * 100) / 3;
  if (trace) note(
    "costTili", "每次攻击消耗体力 L",
    "L = (招式平均前摇 + 招式平均后摇) × 100 / 3",
    `(${tn(coefs.avgPre, 3)} + ${tn(coefs.avgAft, 3)}) × 100 / 3 = ${tn(costTili)}`,
    costTili, 2,
  );

  // 命中率提前计算：回内按「回内量 × 命中率」折算有效加力，而有效加力用于面板攻击 / 面板伤害。
  // 命中公式本身不依赖面板攻击，提前不改变原口径；note 仍在原来的位置输出，保持详情顺序。
  const hitPower =
    ((ctx.prepSkillLevel * 15 * coefs.hitRate) / 100 +
      1000 +
      0.5 * Math.sqrt(ctx.characterExp)) *
      (1 + 0.02 * ctx.effectiveArmStrength) +
    spec.addHit;
  const effHitPower = hitPower * mods.hitPowerMul;
  const expRatio = (ctx.defExp - ctx.characterExp) / (ctx.defExp + ctx.characterExp || 1);
  const battleHit =
    (1 + ctx.hitBonus) *
    effHitPower *
    (1 + coefs.avgHitRate) *
    (2 / (1 + Math.pow(3, expRatio)));
  const bDodge = ctx.battleDodge * mods.battleDodgeMul;
  const bParry = ctx.battleParry * mods.battleParryMul;
  const hitRate =
    (1 - (bDodge * 0.7) / (bDodge * 0.7 + battleHit)) *
    (1 - (bParry * 1.2) / (bParry * 1.2 + battleHit * 0.85));

  // 内省节省比例 × 覆盖率；回内量 × 命中率。两者共同决定「有效加力值」。
  const neiliSave = (spec.neiliSources || []).reduce(
    (sum, s) => sum + (s.kind === "save" ? num(s.effectiveMagnitude ?? s.magnitude) : 0),
    0,
  );
  const neiliRestore = (spec.neiliSources || []).reduce(
    (sum, s) => sum + (s.kind === "restore" ? num(s.magnitude) : 0),
    0,
  );
  // 有效加力只用于耗内速度；面板攻击 / 面板伤害始终用原全局加力值。
  // 按确认：内省 + 回内整体折算完后向上取整。
  const effectivePower = Math.ceil(Math.max(
    0,
    num(ctx.powerValue) * clamp(1 - neiliSave, 0, 1) - neiliRestore * clamp(hitRate, 0, 1),
  ));

  // M 面板攻击力（与「平均气血攻击」弹窗的参考攻击力同口径，结果取整）
  const panelAtk = Math.round(
    ((ctx.prepSkillLevel * 0.03 * coefs.atk +
      ctx.maxNeili / 20 +
      10 +
      Math.pow(ctx.characterExp, 0.4)) *
      (1 + 0.02 * ctx.effectiveArmStrength) +
      ctx.powerValue *
        coefs.powerAtkRate *
        (1 + ctx.prepSkillLevel / 500) *
        (0.001 * ctx.effectiveArmStrength + 0.49)) *
      (1 + ctx.meridianTalAtk / 100) +
    ctx.meridianAtk +
    spec.addPanelAtk,
  );
  const effPanelAtk = panelAtk * mods.panelAtkMul;
  if (trace) note(
    "panelAtk", "面板攻击力",
    "ROUND(((准备等级×0.03×攻击系数 + 内力上限/20 + 10 + 经验^0.4)×(1+0.02×有效臂力) + 加力值×加力攻击系数×(1+准备等级/500)×(0.001×有效臂力+0.49))×(1+经脉天赋攻击加成/100) + 经脉属性攻击加成 + 特性加攻)",
    `[(${tn(ctx.prepSkillLevel)}×0.03×${tn(coefs.atk)} + ${tn(ctx.maxNeili)}/20 + 10 + ${tn(ctx.characterExp)}^0.4)×(1+0.02×${tn(ctx.effectiveArmStrength)}) + ${tn(ctx.powerValue)}×${tn(coefs.powerAtkRate)}×(1+${tn(ctx.prepSkillLevel)}/500)×(0.001×${tn(ctx.effectiveArmStrength)}+0.49))×(1+${tn(ctx.meridianTalAtk)}/100) + ${tn(ctx.meridianAtk)} + ${tn(spec.addPanelAtk)} = ${tn(panelAtk, 0)}`,
    panelAtk, 0,
  );

  // 拳脚没有「神兵伤害力」这个属性，与神兵行口径不同：
  //   面板伤害力里的这一项取文档 Q3「拳脚伤害」固定 460（不随全局「武器基础伤害」变化）；
  //   气血上限伤害公式里引用的「神兵伤害力」取 0。
  // 非拳脚行两处都取该神兵 spec.weaponDamage（「P 列随神兵伤害变化」口径）。
  const panelWeaponDamage = isQuanJiao ? QUANJIAO_BASE_DAMAGE : spec.weaponDamage;
  const qiMaxWeaponDamage = isQuanJiao ? NO_WEAPON_DAMAGE : spec.weaponDamage;

  // N 面板伤害力
  const panelDam = (ctx.powerValue * coefs.powerDamRate) / 80 + panelWeaponDamage + ctx.meridianDam;
  if (trace) note(
    "panelDam", "面板伤害力",
    "加力值 × 加力伤害系数 / 80 + 伤害基准 + 经脉伤害力（拳脚伤害基准固定 460，非拳脚取该神兵伤害）",
    `${tn(ctx.powerValue)} × ${tn(coefs.powerDamRate)} / 80 + ${tn(panelWeaponDamage)} + ${tn(ctx.meridianDam)} = ${tn(panelDam)}`,
    panelDam, 0,
  );

  // O 每次攻击气血伤害 / P 每次攻击气血上限伤害
  // 拳脚主副手（在线文档「计算」sheet 的拳脚隐脉拆分版）：
  //   副手只有 G「招式平均攻击系数」、H「招式平均伤害系数」用自己的，
  //   B/C/D/E/F/I/J/K（面板攻击、面板伤害、命中、前后摇等）全部沿用主手；
  //   总计行 O40 = (O主 + O副) × 0.8、Q40 = (Q主 + Q副) × 0.6。
  //   R40 里的 ($T$10 + 0.1) 已在最终伤害乘区实现：破防加算 + 固定 0.1 左右互搏；结果表只展示合并后的一行。
  // 「计算(隐脉版)」P 列固定再加一次 $L$3(460) 的武器伤害，按确认改为随神兵伤害变化；
  // 拳脚行按上面的口径这一项为 0。
  const qiDamageOf = (avgAtk) =>
    ctx.battleMeridian *
    ((8 * (coefs.damRate + (effPanelAtk * (1 + avgAtk) * coefs.damRate) / 1000)) /
      (1 + (ctx.panelDefense * mods.panelDefenseMul) / 1000)) *
    partFactor;
  const qiMaxDamageOf = (avgDam) =>
    ctx.battleMeridian *
    (panelDam + qiMaxWeaponDamage + avgDam - ctx.protect * 0.3) *
    (100 / (ctx.protect + 100)) *
    partFactor;

  const hasOffhand = coefs.offAvgAtk != null;
  const qiDamage = hasOffhand
    ? (qiDamageOf(coefs.avgAtk) + qiDamageOf(coefs.offAvgAtk)) * OFFHAND_DAMAGE_FACTOR
    : qiDamageOf(coefs.avgAtk);
  const qiMaxDamage = hasOffhand
    ? (qiMaxDamageOf(coefs.avgDam) + qiMaxDamageOf(coefs.offAvgDam)) * OFFHAND_QIMAX_FACTOR
    : qiMaxDamageOf(coefs.avgDam);
  if (trace) {
    // 拳脚详情要把主手 / 副手各自的完整代入式列出来，不能只给最后一步合并
    const qiDamageExprOf = (avgAtk) =>
      `${tn(ctx.battleMeridian)}×8×(${tn(coefs.damRate)} + ${tn(effPanelAtk)}×(1+${tn(avgAtk)})×${tn(coefs.damRate)}/1000)/(1+${tn(ctx.panelDefense)}/1000)×${tn(partFactor)}`;
    const qiMaxDamageExprOf = (avgDam) =>
      `${tn(ctx.battleMeridian)}×(${tn(panelDam)}+${tn(qiMaxWeaponDamage)}+${tn(avgDam)}−${tn(ctx.protect)}×0.3)×100/(${tn(ctx.protect)}+100)×${tn(partFactor)}`;
    const mainQi = qiDamageOf(coefs.avgAtk);
    const offQi = hasOffhand ? qiDamageOf(coefs.offAvgAtk) : 0;
    const mainQiMax = qiMaxDamageOf(coefs.avgDam);
    const offQiMax = hasOffhand ? qiMaxDamageOf(coefs.offAvgDam) : 0;
    note(
      "qiDamage", "气血伤害",
      "实战隐脉 × 8×(伤害系数 + 面板攻击×(1+招均攻击)×伤害系数/1000) / (1+面板防御力/1000) × 部位系数" +
        (hasOffhand ? "\n拳脚主副手合并：(主手 + 副手) × 0.8" : ""),
      hasOffhand
        ? `主手 ${qiDamageExprOf(coefs.avgAtk)} = ${tn(mainQi)}\n副手 ${qiDamageExprOf(coefs.offAvgAtk)} = ${tn(offQi)}\n合并后 (${tn(mainQi)} + ${tn(offQi)}) × 0.8 = ${tn(qiDamage)}`
        : `${qiDamageExprOf(coefs.avgAtk)} = ${tn(qiDamage)}`,
      qiDamage, 0,
    );
    note(
      "qiMaxDamage", "气血上限伤害",
      "实战隐脉 × (面板伤害 + 神兵伤害力 + 招均伤害 − 面板防护力×0.3) × 100/(面板防护力+100) × 部位系数" +
        (hasOffhand ? "\n拳脚主副手合并：(主手 + 副手) × 0.6" : ""),
      hasOffhand
        ? `主手 ${qiMaxDamageExprOf(coefs.avgDam)} = ${tn(mainQiMax)}\n副手 ${qiMaxDamageExprOf(coefs.offAvgDam)} = ${tn(offQiMax)}\n合并后 (${tn(mainQiMax)} + ${tn(offQiMax)}) × 0.6 = ${tn(qiMaxDamage)}`
        : `${qiMaxDamageExprOf(coefs.avgDam)} = ${tn(qiMaxDamage)}`,
      qiMaxDamage, 0,
    );
  }

  // Q 每次攻击总伤害：
  //   最终伤害乘区 = 1 + Σ(降防/提升气血攻击 × 覆盖率) + 拳脚固定 0.1 左右互搏 + 对比时对方乘区负项；
  //   附伤与气血/上限伤害一起进乘区（文档 Q 列口径）；持续类伤害（流血）完全不吃加成，单独加在乘区外；
  //   隐脉已是 qiDamage / qiMaxDamage 内部的独立乘区，不参与这里的加算。
  const finalAtkFactor =
    1 + num(spec.finalAtkFactor) +
    (isQuanJiao ? QUANJIAO_COMBO_BONUS : 0) +
    num(mods.finalAtkDelta);
  const totalDamage =
    (qiDamage + qiMaxDamage + spec.addTrueDam) * finalAtkFactor + num(spec.addDotDam);
  if (trace) note(
    "totalDamage", "单次总伤",
    "(气血伤害 + 上限伤害 + 附伤) × 最终伤害乘区 + 持续伤害",
    `(${tn(qiDamage)} + ${tn(qiMaxDamage)} + ${tn(spec.addTrueDam)}) × ${tn(finalAtkFactor)} + ${tn(spec.addDotDam)} = ${tn(totalDamage)}`,
    totalDamage, 0,
  );

  // 网络延迟（等效体力法，按确认口径）：
  //   Δf 帧按回体速度折算成额外体力消耗 ΔL = Δf × 回气速度 / 40，加到每次出手消耗体力 L 上。
  //   ceil(40 × (L + ΔL) / 回气速度) 恰好 = 原帧数 + Δf，与「单次帧数 10（+2）」显示完全自洽；
  //   满体总伤 / 秒伤 / 秒伤(30帧) 全部由同一个有效体力消耗重算，避免多处口径不一致。
  const rttFrames = ctx.rttFrames ?? 0;
  const rttCostTili = (rttFrames * restore) / 40;
  const effCostTili = costTili + rttCostTili;
  // 耗内速度 = 1 秒内攻击次数 × 加力值（与秒伤同源，含 RTT / 重量加速 / 特性加速）
  const attacksPerSecond = effCostTili > 0 ? restore / effCostTili : 0;
  const neiliSpeed = attacksPerSecond * effectivePower;

  // R 每100体力攻击总伤害
  const per100 = effCostTili > 0 ? (totalDamage * restore) / effCostTili : 0;
  if (trace) note(
    "effCostTili", "有效体力消耗",
    "每次攻击消耗体力 L + RTT帧数 × 回气速度 / 40",
    `${tn(costTili)} + ${tn(rttFrames, 0)} × ${tn(restore)} / 40 = ${tn(effCostTili)}`,
    effCostTili, 2,
  );
  if (trace) note(
    "per100", "满体总伤",
    "单次总伤 × 回气速度 / 有效体力消耗",
    `${tn(totalDamage)} × ${tn(restore)} / ${tn(effCostTili)} = ${tn(per100)}`,
    per100, 0,
  );

  // S 命中力 / T 战斗命中 / U 实际命中率（数值已在前面算出，note 保持原展示顺序）
  if (trace) note(
    "hitRate", "命中率",
    "(1 − 战斗闪避×0.7/(战斗闪避×0.7+战斗命中)) × (1 − 战斗招架×1.2/(战斗招架×1.2+战斗命中×0.85))",
    `(1 − ${tn(bDodge)}×0.7/(${tn(bDodge)}×0.7+${tn(battleHit)})) × (1 − ${tn(bParry)}×1.2/(${tn(bParry)}×1.2+${tn(battleHit)}×0.85)) = ${tn(hitRate)}`,
    hitRate, 4,
  );

  // V 秒伤 / AB 帧数 / AC 每30帧伤害 / Z 秒伤（30帧）
  const dps = per100 * hitRate;
  const framesBase = restore > 0 ? Math.ceil((avgDuration * 100 * 40) / 3 / restore) : 0;
  const frames = framesBase + rttFrames;
  const per30 = frames > 0 ? (totalDamage * 30) / frames : 0;
  const dps30 = per30 * hitRate;
  if (trace) note("dps", "秒伤", "满体总伤 × 实际命中率", `${tn(per100)} × ${tn(hitRate)} = ${tn(dps)}`, dps, 0);
  if (trace) note(
    "frames", "单次帧数",
    "ROUNDUP((前摇 + 后摇) × 100 × 40 / 3 / 回气速度) + RTT帧数",
    `${tn(framesBase, 0)} + ${tn(rttFrames, 0)} = ${tn(frames, 0)}`,
    frames, 0,
  );
  if (trace) note("dps30", "秒伤（30帧）", "单次总伤 × 30 / 单次帧数 × 实际命中率", `${tn(totalDamage)} × 30 / ${tn(frames, 0)} × ${tn(hitRate)} = ${tn(dps30)}`, dps30, 0);

  return {
    key: `${id}::${weaponName}`,
    id,
    name: skill.name || id,
    methods: String(skill?.methods || ""),
    powerValue: ctx.powerValue,
    family,
    isNpc,
    damageAttr,
    weapon: weaponName,
    // 显示用：拳脚行为【主手分支/副手分支】，神兵行保持神兵名；计算列仍用 weapon 原名
    weaponDisplay: weaponDisplay || weaponName,
    offhandId: coefs.offId || "",
    offhandName: coefs.offName || "",
    hasOffhand,
    isQuanJiao,
    panelAtk,
    panelDam,
    panelWeaponDamage,
    qiMaxWeaponDamage,
    qiDamage,
    qiMaxDamage,
    totalDamage,
    per100,
    hitRate,
    dps,
    expectSpeed: weightRate,
    restore,
    frames,
    framesBase,
    rttFrames,
    rttCostTili,
    effCostTili,
    attacksPerSecond,
    effectivePower,
    neiliSave,
    neiliRestore,
    neiliPowerFactor: clamp(1 - neiliSave, 0, 1),
    neiliSpeed,
    dps30,
    // 中间量（对比用）
    partFactor,
    weightTier,
    speedMult,
    costTili,
    avgDuration,
    spec,
    coefs,
    hitPower,
    battleHit,
  };
}

/** 构建全部行
 *  weaponView: "best" = 每武学只保留秒伤第 1 名 / "top2" = 第 1、2 名 / "all" = 全部神兵。
 *  兼容旧参数 onlyBest（true → best，false → all）。
 *  offhand 取全局常量里的副手拳脚 id；useComboOffhand 打开时，
 *  有互备拳脚（skill.combob）的拳脚行强制改用绑定互备拳脚，优先级高于下拉框。
 *  非拳脚行完全不受副手影响；派生量始终显示下拉框选中的副手。
 */
export function buildAllRows({ skillData, skillAutoData, weaponSpecialsData, activeZhaoData, atk, def, globals, showNpc, onlyBest, weaponView, forgotten = false, useComboOffhand = false, quanjiaoSpecMap = null, quanjiaoDefBonus = 0, balanceNeili = false }) {
  const weaponMode = weaponView || (onlyBest ? "best" : "all");
  const ctx = deriveContext(atk, def, globals, { forgotten, quanjiaoDefBonus });
  // 平衡耗内速度参考：前后摇合计 1.5 → L=50；固定 +20% 重量加速且无特性加速；
  // 拳脚 / 暗器无重量加速时用 0。RTT 与出手频率口径保持一致。
  const referenceNeiliSpeed = (weaponName) => {
    const noWeight = !weaponName || NO_WEIGHT_SPEED.includes(weaponName);
    const refRestore = ctx.baseRestore * (noWeight ? 1 : 1.2);
    const refEffCost = 50 + ((ctx.rttFrames || 0) * refRestore) / 40;
    return refEffCost > 0 ? (refRestore / refEffCost) * num(atk.powerValue) : 0;
  };
  const specMap = buildWeaponSpecMap(weaponSpecialsData, activeZhaoData, ctx);
  const skills = collectSkills(skillData, showNpc);
  const rows = [];

  const selectedOffhandId = globals.offhand || DEFAULT_OFFHAND;
  const selectedOffhandInfo = getOffhandInfo(selectedOffhandId, skillData, skillAutoData);
  // 供派生量卡片与公式弹窗使用：始终是下拉框选中的副手，不受互备开关影响
  ctx.offhand = selectedOffhandInfo;
  ctx.useComboOffhand = !!useComboOffhand;

  const infoCache = new Map([[selectedOffhandId, selectedOffhandInfo]]);
  const infoFor = (id) => {
    if (!infoCache.has(id)) infoCache.set(id, getOffhandInfo(id, skillData, skillAutoData));
    return infoCache.get(id);
  };

  for (const item of skills) {
    const coefs = getSkillCoefs(item.skill, skillAutoData);
    if (!coefs.count || coefs.avgPre + coefs.avgAft <= 0) continue; // 无被动招式数据则跳过
    const weapons = getWeaponsForSkill(item.id, item.skill);
    // 按「武学类型」筛选口径判定拳脚：决定主副手合并、副手系数与伤害力口径
    const quanJiao = isQuanJiaoSkill(item.skill);

    let rowCoefs = coefs;
    if (quanJiao) {
      let offId = selectedOffhandId;
      const comboId = item.skill.combob;
      if (useComboOffhand && comboId && skillData?.skills?.[comboId]) offId = comboId;
      const off = infoFor(offId);
      rowCoefs = {
        ...coefs,
        offAvgAtk: off.avgAtk,
        offAvgDam: off.avgDam,
        offId: off.id,
        offName: off.name,
      };
    }

    // 拳脚行：按主手 wxclassify 与实际副手 wxclassify 各取一套分支特性，六个槽位全部生效。
    // 无分类（wxclassify=0）的一侧不提供特性；两侧都无分类则退回空 spec。
    let quanJiaoSpec = null;
    let weaponDisplay = "";
    if (quanJiao) {
      const mainLabel = getQuanJiaoBranchLabel(item.skill);
      const offLabel = getQuanJiaoBranchLabel(skillData?.skills?.[rowCoefs.offId]);
      weaponDisplay = `【${mainLabel}/${offLabel}】`;
      if (quanjiaoSpecMap) {
        const mainKey = getQuanJiaoBranchKey(item.skill);
        const offKey = getQuanJiaoBranchKey(skillData?.skills?.[rowCoefs.offId]);
        quanJiaoSpec = mergeSpecs(
          mainKey ? quanjiaoSpecMap[mainKey] : null,
          offKey ? quanjiaoSpecMap[offKey] : null,
          ctx,
        );
      }
    }

    const group = [];
    for (const weapon of weapons) {
      const rawSpec = quanJiao
        ? (quanJiaoSpec || emptySpec(ctx))
        : (specMap[weapon] || specMap[""] || emptySpec(ctx));
      const baseArgs = { ...item, weapon, weaponDisplay, coefs: rowCoefs, ctx, globals, isQuanJiao: quanJiao };
      // 覆盖率依赖该行出手频率，而加速特性又影响出手频率：
      // 全额特性 → 覆盖率 → 折算 → 重算覆盖率 → 最终折算（迭代一次收敛）。
      const needsCoverage =
        rawSpec.debuffs.length || rawSpec.speedSources?.length || rawSpec.multSources?.length ||
        // 即使特性不影响伤害（如内省），详情弹窗也要显示覆盖率，因此同样计算泊松覆盖
        rawSpec.allSpecs?.some((s) => Number(s.ct) !== 0);
      let spec = rawSpec;
      if (needsCoverage) {
        // 自身加速 → 出招频率 → 覆盖率 → 加速幅度 是互相依赖的，迭代到收敛；
        // 持续伤害也按最终覆盖率折算，同样需要跟着迭代。
        let probe = calcRow({ ...baseArgs, spec: rawSpec });
        // 固定迭代 4 轮：不用 dps 差值提前退出，避免伤害项互相抵消时覆盖率先收敛到旧值
        for (let i = 0; i < 4; i++) {
          spec = applyCoverage(rawSpec, computeCoverage(rawSpec, probe));
          probe = calcRow({ ...baseArgs, spec });
        }
      }
      let row = calcRow({ ...baseArgs, spec });
      if (balanceNeili) {
        const ref = referenceNeiliSpeed(weapon);
        if (row.attacksPerSecond > 0 && row.neiliSpeed > ref) {
          // 平衡会下调该行的虚拟加力值，面板 / 伤害等都用这个新加力值重算；
          // 只有耗内速度再按内省/回内折算。目标有效加力向下取整，保证不超过参考。
          const targetEffPower = Math.floor(ref / row.attacksPerSecond);
          const neededPower =
            row.neiliPowerFactor > 0
              ? (targetEffPower + row.neiliRestore * row.hitRate) / row.neiliPowerFactor
              : ctx.powerValue;
          row = calcRow({ ...baseArgs, ctx: { ...ctx, powerValue: neededPower }, spec });
        }
      }
      group.push(row);
    }
    if (weaponMode !== "all" && group.length > 1) {
      group.sort((a, b) => b.dps - a.dps);
      rows.push(...group.slice(0, weaponMode === "top2" ? 2 : 1));
    } else {
      rows.push(...group);
    }
  }
  // showNpc 开启时，NPC 武学在名称后标注（NPC），表格 / 下拉 / 弹窗 / 复制统一带出
  for (const row of rows) {
    if (row.isNpc && !row.name.includes("（NPC）")) row.name = `${row.name}（NPC）`;
  }
  return { rows, ctx, specMap };
}

/* ==================== 对比：减益生效 ==================== */

/**
 * 晕迷等效降攻速（触发频率法）：
 *
 *  1) 施加方每秒实际触发次数
 *       f_A   = AA_A / effCostTili_A        与表格秒伤 dps = 单次伤害 × AA/L × 命中率 同源
 *       λ     = p × f_A × hitRate_A         p 为神兵特性的触发概率，晕迷只在命中时触发
 *     RTT 越大 → effCostTili 越大 → 触发越少，与网络延迟对秒伤的影响一致。
 *
 *  2) 每次晕迷让被控方损失的「回体时间」
 *       体力循环：出手消耗 L_B 后体力回到 100-L_B，再匀速回体到 100，
 *       故任一体力 = (100-L_B) + [0,L_B] 上的均匀波动，平均剩余体力
 *         E_clear = (100-L_B) + L_B/2 = TILI_MAX - L_B/2
 *       晕迷把体力清空，重新攒回 E_clear 需要 E_clear / AA_B 秒；
 *       晕迷 D 秒内停手且不能回体，再损失 D 秒。
 *       lossSeconds = D + E_clear / AA_B
 *
 *  3) 拆成两部分，作用于对方体力恢复速度：
 *       「晕迷停手」用与其它减益一致的泊松覆盖率 1 − exp(−λD)，重叠触发不重复停手；
 *       「体力清空」每次触发都会清空一次体力，按触发次数线性累计 λ×E_clear/AA_B。
 *     rate = clamp(停手 + 清空, 0, 1)
 *
 * 三弦奏 → 玉心清虚剑默认参数：p=0.1、D=1s、AA_A=146.90、effCostTili_A=50.68、
 * hitRate_A=0.9096、L_B=25、AA_B=132.42 → λ=0.2637、停手 23.18%、清空 17.42%、
 * rate=40.60%。
 */
export function stunDebuffBreakdown(debuff, selfRow, opponentRow) {
  const p = clamp(num(debuff.probability), 0, 1);
  const D = num(debuff.duration) || 1;
  const AAa = selfRow.restore;
  const effLa = selfRow.effCostTili > 0 ? selfRow.effCostTili : selfRow.costTili;
  const hitA = clamp(num(selfRow.hitRate), 0, 1);
  const AAb = opponentRow.restore;
  const Lb = opponentRow.costTili;
  const empty = {
    p, D, AAa, effLa, hitA, AAb, Lb,
    fA: 0, lambda: 0, Eclear: 0, clearSeconds: 0, lossSeconds: 0,
    stopRate: 0, clearRate: 0, rate: 0,
  };
  if (!(AAa > 0) || !(effLa > 0) || !(AAb > 0)) return empty;
  const fA = AAa / effLa;
  const lambda = p * fA * hitA;
  const Eclear = Math.max(0, TILI_MAX - Lb + Lb / 2);
  const clearSeconds = Eclear / AAb;
  const lossSeconds = D + clearSeconds;
  const stopRate = clamp(1 - Math.exp(-lambda * D), 0, 1); // 泊松覆盖率
  const clearRate = clamp(lambda * clearSeconds, 0, 1);    // 按触发次数线性累计
  return {
    p, D, AAa, effLa, hitA, AAb, Lb,
    fA,
    lambda,
    Eclear,
    clearSeconds,
    lossSeconds,
    stopRate,
    clearRate,
    rate: clamp(stopRate + clearRate, 0, 1),
  };
}

export function stunToSpeedDebuff(debuff, selfRow, opponentRow) {
  return stunDebuffBreakdown(debuff, selfRow, opponentRow).rate;
}

/**
 * 同一次攻击触发的多条晕迷合并：概率 1−∏(1−pᵢ)，持续时间取最长（不叠加）。
 * 供对比弹窗与双击详情弹窗共用，保证两处展示口径一致。
 */
export function mergeStunDebuffs(debuffs = []) {
  const stuns = debuffs.filter((d) => d.kind === "stun");
  if (!stuns.length) return null;
  const probability = 1 - stuns.reduce(
    (notHit, d) => notHit * (1 - clamp(num(d.probability), 0, 1)),
    1,
  );
  const duration = Math.max(...stuns.map((d) => Math.max(0, num(d.duration) || 1)));
  return { count: stuns.length, probability, duration, sources: stuns };
}

/**
 * 把一方的减益拆成两类修正：
 *  - parry/dodge：提升「自己」的命中（作用于自己那一行）
 *  - spd/hit/stun：压低「对方」的输出（作用于对方那一行）
 *  - atk（降目标攻击 / 气血伤害能力）：作为对方「最终伤害乘区」的加算负项
 *  - def：自身最终伤害乘区正项，主表已按覆盖率折算一次；对比弹窗只显示、不再叠加
 * 所有减益幅度在 buildAllRows 里已乘泊松覆盖率 u = 1 − exp(−λD)，此处直接使用。
 */
export function buildCompareMods(selfRow, oppRow) {
  const selfMods = { ...DEFAULT_MODS };
  const oppMods = { ...DEFAULT_MODS };
  const details = [];
  const cv = (d) => (d.coverage != null ? `（覆盖 ${(d.coverage * 100).toFixed(1)}%）` : "");

  // 按确认：对比明细只列「降低对方输出」的特性。自身乘区来源（降防 / 自身气血攻击 /
  // 左右互搏）与降招架 / 降闪避仍参与计算，但不再展示在对比弹窗里。
  for (const d of selfRow.spec.debuffs) {
    if (d.kind === "parry") selfMods.battleParryMul *= 1 - d.magnitude;
    else if (d.kind === "dodge") selfMods.battleDodgeMul *= 1 - d.magnitude;
  }

  // 多个晕迷来自同一次攻击，概率独立但时间不叠加：
  // 先合并为 1 − ∏(1 − pᵢ)，持续时间取最长，再用合并后的概率算等效降攻速。
  const stunMerge = mergeStunDebuffs(selfRow.spec.debuffs);
  if (stunMerge) {
    const { count, probability: pTotal, duration, sources: stuns } = stunMerge;
    const mergedName = stuns.length > 1 ? "晕迷（合并）" : (stuns[0].name || "晕迷");
    const merged = {
      ...stuns[0],
      code: "STUN_MERGED",
      name: mergedName,
      label: mergedName,
      probability: pTotal,
      duration,
      magnitude: 0,
      signed: 0,
    };
    const parts = stunDebuffBreakdown(merged, selfRow, oppRow);
    oppMods.restoreMul *= 1 - parts.rate;
    details.push({
      ...merged,
      target: "压低对方输出",
      effect: `晕迷 ${duration}s（合计触发 ${(pTotal * 100).toFixed(1)}%${stuns.length > 1 ? `，由 ${stuns.length} 条合并` : ""}）→ 等效降攻速 ${(parts.rate * 100).toFixed(2)}%`,
      // 对比弹窗展开影响因素与代入算式
      stunParts: parts,
      stunSources: stuns.map((s) => `${s.name || s.code} ${(clamp(num(s.probability), 0, 1) * 100).toFixed(2)}% / ${num(s.duration) || 1}s`),
    });
  }

  for (const d of selfRow.spec.debuffs) {
    if (d.kind === "spd") {
      oppMods.restoreMul *= 1 - d.magnitude;
      details.push({ ...d, target: "压低对方输出", effect: `体力恢复速度 ×${(1 - d.magnitude).toFixed(3)}${cv(d)}` });
    } else if (d.kind === "atk") {
      // 降对方攻击 / 气血伤害能力：对方最终伤害乘区的加算负项
      oppMods.finalAtkDelta -= d.magnitude;
      details.push({ ...d, target: "压低对方输出", effect: `对方最终伤害乘区 -${d.magnitude.toFixed(4)}${cv(d)}` });
    } else if (d.kind === "hit") {
      oppMods.hitPowerMul *= 1 - d.magnitude;
      details.push({ ...d, target: "压低对方输出", effect: `命中力 ×${(1 - d.magnitude).toFixed(3)}${cv(d)}` });
    }
  }
  return { selfMods, oppMods, details };
}

/**
 * 两行对比：互相施加减益后重算全部列。
 */
export function calcCompare(rowA, rowB, ctx, globals) {
  const a = buildCompareMods(rowA, rowB);
  const b = buildCompareMods(rowB, rowA);

  const modsA = { ...DEFAULT_MODS };
  const modsB = { ...DEFAULT_MODS };
  // A 的减益里作用于自己的部分 + B 的减益里作用于 A 的部分
  Object.assign(modsA, a.selfMods);
  for (const k of Object.keys(DEFAULT_MODS)) {
    if (k === "finalAtkDelta") continue; // 乘区负项加算，不走乘法
    if (b.oppMods[k] !== 1) modsA[k] *= b.oppMods[k];
  }
  modsA.finalAtkDelta = num(a.selfMods.finalAtkDelta) + num(b.oppMods.finalAtkDelta);
  Object.assign(modsB, b.selfMods);
  for (const k of Object.keys(DEFAULT_MODS)) {
    if (k === "finalAtkDelta") continue;
    if (a.oppMods[k] !== 1) modsB[k] *= a.oppMods[k];
  }
  modsB.finalAtkDelta = num(b.selfMods.finalAtkDelta) + num(a.oppMods.finalAtkDelta);

  const baseArgsA = {
    id: rowA.id, skill: { name: rowA.name }, family: rowA.family, isNpc: rowA.isNpc,
    weapon: rowA.weapon, weaponDisplay: rowA.weaponDisplay, spec: rowA.spec, coefs: rowA.coefs, ctx, globals,
    isQuanJiao: rowA.isQuanJiao,
  };
  const baseArgsB = {
    id: rowB.id, skill: { name: rowB.name }, family: rowB.family, isNpc: rowB.isNpc,
    weapon: rowB.weapon, weaponDisplay: rowB.weaponDisplay, spec: rowB.spec, coefs: rowB.coefs, ctx, globals,
    isQuanJiao: rowB.isQuanJiao,
  };

  // 平衡耗内速度会给每行设置不同的虚拟加力值；对比 / 相对秒伤也必须用各自的加力重算。
  const ctxA = { ...ctx, powerValue: rowA.powerValue ?? ctx.powerValue };
  const ctxB = { ...ctx, powerValue: rowB.powerValue ?? ctx.powerValue };
  const resultA = calcRow({ ...baseArgsA, ctx: ctxA, mods: modsA });
  const resultB = calcRow({ ...baseArgsB, ctx: ctxB, mods: modsB });

  // 恢复气血折算：与附伤同通道（每次攻击期望回血 = 触发概率 × 回血量），
  // 秒伤增量 = 期望回血 × 出手频率 × 命中率，全部取「对比后」的行。
  // 按确认只在对比弹窗生效、只算气血（qi）类，主表秒伤不变。
  const healDpsOf = (row, result) => {
    const perHit = num(row.spec?.healPerHit);
    if (perHit <= 0 || result.effCostTili <= 0) return 0;
    const f = result.restore / result.effCostTili;
    return perHit * f * clamp(num(result.hitRate), 0, 1);
  };

  return {
    resultA,
    resultB,
    detailsA: a.details, // A 对 B 施加的减益
    detailsB: b.details, // B 对 A 施加的减益
    modsA,
    modsB,
    healDpsA: healDpsOf(rowA, resultA),
    healDpsB: healDpsOf(rowB, resultB),
    healSourcesA: rowA.spec?.healSources || [],
    healSourcesB: rowB.spec?.healSources || [],
  };
}
