// 拳脚特性（谙 / 浅谙）→ 秒伤计算通道
// 数据源：character.json（按 peculiarityid 合并、按 level 取条目）+ characterPool.json（槽位）
//         + activeZhao.Effect（ff_* 效果的 arg1/arg2/duration/target）
// 结算口径与神兵特性一致：conditiontype=0 走面板加成；2/3 的 formula 是触发概率，
// Effect.arg2 是效果值公式（含 z1/z2/z3、currstr/currdex/currcon/currjqdamage）。
import { evalExpr, makeFormulaVars, emptySpec } from "./dpsCalc.js";
import {
  QUANJIAO_BRANCHES,
  PASSIVE_RESULT_SLOT,
  DEBUFF_ARG1_MAP,
  FINAL_ATK_ARG1,
  isDotDamageEffect,
} from "../data/dpsConstants.js";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const codeOf = (se) => String(Array.isArray(se) ? (se[0] ?? "") : "");

const BRANCH_BY_ID = Object.fromEntries(
  QUANJIAO_BRANCHES.map((b) => [b.id, b.key]),
);

/**
 * 构建拳脚特性目录：
 *  - groups: 特性名 → { name, pecid, branch, slots, text, byLevel }
 *  - byBranchSlot["zhang-1"] = [{ name, label, text }, ...]，按中文名排序
 * 只保留谙 / 浅谙特性（名称以「谙」结尾）。
 * text 是 character.json 的特性描述，供槽位下拉框悬停提示使用。
 */
export function buildQuanJiaoCatalog(characterData, characterPoolData) {
  const chInner = characterData?.["1"] || characterData || {};
  const poolInner = characterPoolData?.["1"] || characterPoolData || {};
  const pecSlots = new Map();
  for (const p of Object.values(poolInner)) {
    if (!p || p.peculiarityid == null || p.papool == null) continue;
    const slot = Number(String(p.papool).slice(-1));
    if (!pecSlots.has(p.peculiarityid)) pecSlots.set(p.peculiarityid, new Set());
    pecSlots.get(p.peculiarityid).add(slot);
  }

  const groups = new Map();
  for (const e of Object.values(chInner)) {
    if (!e || !/谙$/.test(String(e.name || ""))) continue;
    if (!groups.has(e.name)) {
      groups.set(e.name, {
        name: e.name,
        pecid: e.peculiarityid,
        branch: BRANCH_BY_ID[String(e.peculiarityid).charAt(0)] || "",
        slots: pecSlots.get(e.peculiarityid) || new Set(),
        text: String(e.text || ""),
        byLevel: new Map(),
      });
    }
    const g = groups.get(e.name);
    if (!g.text && e.text) g.text = String(e.text);
    g.byLevel.set(Number(e.level), e);
  }

  const byBranchSlot = {};
  for (const b of QUANJIAO_BRANCHES) {
    for (const slot of [1, 2, 3]) byBranchSlot[`${b.key}-${slot}`] = [];
  }
  for (const g of groups.values()) {
    if (!g.branch) continue;
    for (const slot of g.slots) {
      const list = byBranchSlot[`${g.branch}-${slot}`];
      if (list) list.push({ name: g.name, label: g.name, text: g.text });
    }
  }
  for (const list of Object.values(byBranchSlot)) {
    list.sort((a, b) => a.label.localeCompare(b.label, "zh"));
  }
  return { groups, byBranchSlot };
}

// 每个分支独立的公式变量：谙技值 → currjqdamage / jqdamage；槽位参数 → z1..z4
export function makeQuanJiaoVars(atk, globals, branchCfg, specialEffect = []) {
  const vars = makeFormulaVars(atk, globals);
  const jq = num(branchCfg?.jq);
  vars.currjqdamage = jq;
  vars.jqdamage = jq;
  for (let i = 1; i <= 4; i++) vars[`z${i}`] = num(specialEffect[i]);
  return vars;
}

/**
 * 防守方「拳脚特性防御加成」的取值：
 * 掌 = 掌分支三个槽位里 conditiontype=0 且结果为 DEF 的公式值之和；
 * 腿同理；「掌+腿」为两者之和。非 DEF 类特性记 0。
 */
export function getQuanJiaoDefValues(config, catalog, atk, globals) {
  const out = {};
  for (const b of QUANJIAO_BRANCHES) {
    const cfg = config?.[b.key] || {};
    const vars = makeQuanJiaoVars(atk, globals, cfg);
    let sum = 0;
    for (const slot of [1, 2, 3]) {
      const g = catalog.groups.get(cfg[`s${slot}`]);
      const e = g?.byLevel.get(Number(cfg[`l${slot}`]));
      if (!e || Number(e.conditiontype) !== 0) continue;
      const se = Array.isArray(e.specialEffect) ? e.specialEffect : [];
      if (se[0] !== "DEF") continue;
      sum += evalExpr(e.formula, vars);
    }
    out[b.key] = sum;
  }
  return out;
}

export function getQuanJiaoDefBonus(mode, defValues) {
  if (mode === "zhang") return num(defValues?.zhang);
  if (mode === "zhang+tui") return num(defValues?.zhang) + num(defValues?.tui);
  return 0;
}

// Effect.arg2 可能是数字常量，也可能是含 z 参数的公式字符串
function evalMagnitude(arg2, vars) {
  if (typeof arg2 === "number") return Math.abs(arg2);
  const s = String(arg2 ?? "").trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Math.abs(Number(s));
  return Math.abs(evalExpr(arg2, vars));
}

function evalSigned(arg2, vars) {
  if (typeof arg2 === "number") return arg2;
  const s = String(arg2 ?? "").trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return evalExpr(arg2, vars);
}

/**
 * 按分支构建一套（3 个槽位）拳脚特性 spec，结构与神兵 emptySpec 一致，
 * 便于直接复用覆盖率 / 减益 / 对比弹窗链路。
 * healPerHit 是「每次攻击期望回血」，不进主表单次总伤（按确认只在对比弹窗生效）。
 */
export function buildQuanJiaoSpecMap({ config, catalog, activeZhaoData, ctx }) {
  const effects = activeZhaoData?.Effect || {};
  const out = {};
  for (const b of QUANJIAO_BRANCHES) {
    const cfg = config?.[b.key] || {};
    const spec = emptySpec(ctx);
    for (const slot of [1, 2, 3]) {
      const name = cfg[`s${slot}`];
      const level = Number(cfg[`l${slot}`]);
      const g = catalog.groups.get(name);
      const e = g?.byLevel.get(level);
      if (!e) continue;
      const se = Array.isArray(e.specialEffect) ? e.specialEffect : [];
      const vars = makeQuanJiaoVars(ctx.atk, ctx.globals, cfg, se);
      const ct = Number(e.conditiontype);
      const source = `${b.label}·${slot}槽`;
      let prob = 1;
      // 每条配置的特性都留档（含未参与计算的），计算详情弹窗据此完整列出
      const record = (channel, value, opts = {}) => {
        spec.allSpecs.push({
          id: `${b.key}-${slot}::${codeOf(se)}::${spec.allSpecs.length}`,
          source, name: e.name || name, code: codeOf(se), ct,
          channel, value: num(value),
          probability: ct === 0 ? 1 : clamp(num(opts.probability ?? prob), 0, 1),
          duration: num(opts.duration),
          coverage: ct === 0 ? 1 : (opts.coverage ?? null),
          effect: opts.effect ?? (ct === 0 ? num(value) : null),
          used: opts.used !== false,
          note: opts.note || String(e.text || ""),
          formula: String(e.formula || ""),
        });
      };

      if (ct === 0) {
        const slotKey = PASSIVE_RESULT_SLOT[se[0]];
        const v = evalExpr(e.formula, vars);
        if (!slotKey) {
          record("不参与计算", v, {
            used: false,
            note: String(e.text || ""),
          });
          continue;
        }
        if (slotKey === "addPanelAtk") spec.addPanelAtk += v;
        else if (slotKey === "addHit") spec.addHit += v;
        else if (slotKey === "weaponDamage") spec.weaponDamage += v;
        record(
          slotKey === "weaponDamage" ? "面板伤害" : slotKey === "addPanelAtk" ? "面板攻击" : "命中力",
          v, { effect: v },
        );
        spec.specialLabels.push(`${b.label}·${slot}槽 ${e.name} 面板 +${v.toFixed(1)}`);
        continue;
      }

      prob = clamp(evalExpr(e.formula, vars), 0, 1);
      const code = codeOf(se);
      const eff = effects[code] || {};
      const arg1 = String(eff.arg1 || "");
      const arg2 = eff.arg2;
      const target = String(eff.target || "");
      const duration = num(eff.duration);
      const magnitude = evalMagnitude(arg2, vars);
      const signed = evalSigned(arg2, vars);
      const label = `${b.label}·${slot}槽 ${e.name || code}`;

      if (arg1 === "qi" && target === "目标") {
        if (isDotDamageEffect(eff)) {
          // 持续类伤害（流血）：不吃任何伤害加成，单独加在总伤之外
          const sourceId = `${b.key}-${slot}::${code}::${spec.allSpecs.length}`;
          spec.addDotDam += prob * magnitude;
          spec.dotSources.push({ sourceId, name: label, code, probability: prob, magnitude, duration });
          record("持续伤害", magnitude, { probability: prob, duration, effect: prob * magnitude, note: "乘区外，不吃任何伤害加成" });
          spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
          spec.specialLabels.push(`${label} 持续伤害 ${(prob * magnitude).toFixed(1)}`);
        } else {
          // 即时附伤：与神兵附伤同通道，触发概率 × 效果值，随最终伤害乘区一起放大
          spec.addTrueDam += prob * magnitude;
          record("即时附伤", magnitude, { probability: prob, duration, effect: prob * magnitude });
          spec.specialLabels.push(`${label} 附伤 ${(prob * magnitude).toFixed(1)}`);
        }
      } else if (arg1 === "qi" && target === "自己") {
        // 恢复气血：只在对比弹窗折算秒伤，主表不变
        spec.healPerHit += prob * magnitude;
        spec.healSources.push({ name: label, code, probability: prob, magnitude });
        record("恢复气血", magnitude, { probability: prob, duration, effect: prob * magnitude, note: "仅对比弹窗折算秒伤" });
      } else if (arg1 === "atkSpeedFactor" && target === "自己") {
        const sourceId = `${b.key}-${slot}::${code}::${spec.allSpecs.length}`;
        spec.speedInc += magnitude;
        spec.speedSources.push({ sourceId, code, probability: prob, duration: duration || 4, magnitude });
        record("自身攻速", magnitude, { probability: prob, duration, effect: magnitude });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
        spec.specialLabels.push(`${label} 加速 +${magnitude.toFixed(4)}`);
      } else if (arg1 === "晕迷" || /晕迷/.test(arg1)) {
        const sourceId = `${b.key}-${slot}::${code}::${spec.allSpecs.length}`;
        const effDuration = duration || 1;
        spec.debuffs.push({
          code, sourceId, name: e.name || "晕迷", kind: "stun", label: "晕迷", arg1,
          duration: effDuration, probability: prob, magnitude: 0, signed: 0,
        });
        record("晕迷", 0, { probability: prob, duration: effDuration, note: "合并概率后算等效降攻速" });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
      } else if (arg1 === "内省" || arg1 === "neili") {
        // 影响耗内速度：内省按节省比例×泊松覆盖率；回内按回内量×命中率（在 calcRow 折算）
        const sourceId = `${b.key}-${slot}::${code}::${spec.allSpecs.length}`;
        const kind = arg1 === "内省" ? "save" : "restore";
        spec.neiliSources.push({
          sourceId, code, kind, name: label,
          probability: prob, duration: duration || 4, magnitude,
        });
        record(kind === "save" ? "节省内力" : "回复内力", magnitude, {
          probability: prob, duration: duration || 4,
          note: "折算到耗内速度",
        });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
      } else if (arg1 === "定身" || arg1 === "截脉") {
        // 定身 / 截脉按现口径不计算；内省 / 回内已单独计入耗内速度
        record("不参与计算", magnitude, { probability: prob, duration, used: false, note: "按确认不参与计算" });
      } else if (arg1 === "qiAtkFactor" && target === "自己") {
        // 提升自身气血攻击能力：与降防、左右互搏同属一个乘区，按覆盖率折算后加算
        const dir = signed >= 0 ? 1 : -1;
        const sourceId = `${b.key}-${slot}::${code}::${spec.allSpecs.length}`;
        spec.multSources.push({
          sourceId, code, name: e.name || label, kind: "qiAtk",
          label: dir > 0 ? "提升自身气血攻击" : "降低自身气血攻击",
          probability: prob, duration: duration || 4, magnitude: Math.abs(signed),
          signed: dir * Math.abs(signed), dir,
        });
        record("最终伤害乘区 · 自身气血攻击", Math.abs(signed), {
          probability: prob, duration, effect: dir * Math.abs(signed),
        });
        spec.allSpecs[spec.allSpecs.length - 1].id = sourceId;
        spec.finalAtkFactor += dir * Math.abs(signed);
        spec.specialLabels.push(`${label} 气血攻击乘区 ${dir > 0 ? "+" : "-"}${Math.abs(signed).toFixed(4)}`);
      } else if (DEBUFF_ARG1_MAP[arg1]) {
        const map = DEBUFF_ARG1_MAP[arg1];
        const sourceId = `${b.key}-${slot}::${code}::${spec.allSpecs.length}`;
        spec.debuffs.push({
          code, sourceId, name: e.name || map.label, kind: map.kind, label: map.label,
          arg1, target, duration, probability: prob, magnitude, signed,
        });
        const isDefMult = FINAL_ATK_ARG1.includes(arg1) && signed < 0 && target !== "自己";
        if (isDefMult) {
          spec.multSources.push({
            sourceId, code, name: e.name || map.label, kind: "def", label: map.label,
            probability: prob, duration: duration || 4, magnitude: Math.abs(signed),
            signed, dir: 1,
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
        record("不参与计算", magnitude, { probability: prob, duration, used: false, note: String(e.text || "按口径忽略") });
      }
    }
    out[b.key] = spec;
  }
  return out;
}

