// 秒伤计算页 - 双击表格行打开的「计算详情」弹窗
// 所有数值与正文计算同源：链路步骤由 calcRow({ trace }) 现场重算，
// 增益 / 覆盖率 / 减益直接取该行 spec（buildAllRows 已按泊松覆盖率折算）。
import { el } from "../utils/dom.js";
import { Modal } from "./Modal.js";
import { calcRow, mergeStunDebuffs } from "../core/dpsCalc.js";
import {
  ATK_FIELDS, DEF_FIELDS, GLOBAL_FIELDS, QUANJIAO_COMBO_BONUS,
} from "../data/dpsConstants.js";

const num = (v, d = 4) => Number.isFinite(v)
  ? Number(v.toFixed(d)).toLocaleString("zh-CN", { maximumFractionDigits: d })
  : "—";
const pct = (v) => Number.isFinite(v) ? `${(v * 100).toFixed(2)}%` : "—";
const signed = (v) => `${v >= 0 ? "+" : "−"}${num(Math.abs(v))}`;

// 与表格展示精度一致：命中率 2 位百分比，帧数为整数，体力相关 2 位，其余取整
function stepValue(t) {
  if (t.key === "hitRate") return pct(t.value);
  if (t.key === "costTili" || t.key === "effCostTili") return num(t.value, 2);
  if (t.key === "battleMeridian" || t.key === "avgAtk" || t.key === "avgDam") return num(t.value, 4);
  return num(t.value, 0);
}

function section(title, subtitle, children, extraClass = "") {
  return el("section", { class: `dps-detail-sec ${extraClass}`.trim() }, [
    el("div", { class: "dps-detail-sec-head" }, [
      el("strong", {}, title),
      subtitle ? el("span", { class: "dps-detail-sec-sub" }, subtitle) : null,
    ]),
    children,
  ]);
}

function table(headers, rows) {
  return el("div", { class: "dps-detail-table-wrap" }, [
    el("table", { class: "dps-detail-table" }, [
      el("thead", {}, [el("tr", {}, headers.map((h) => el("th", {}, h)))]),
      el("tbody", {}, rows.map((cells) =>
        el("tr", {}, cells.map((c, i) => el("td", { class: i === 0 ? "dps-detail-name" : "" }, c))))),
    ]),
    rows.length ? null : el("div", { class: "dps-detail-empty" }, "无"),
  ]);
}

function chip(label, value) {
  return el("div", { class: "dps-detail-chip" }, [
    el("span", {}, label),
    el("strong", {}, value),
  ]);
}

export function showDpsRowDetailModal(row, ctx, globals) {
  if (!row || !ctx) return;
  const trace = [];
  calcRow({
    id: row.id,
    skill: { name: row.name },
    family: row.family,
    isNpc: row.isNpc,
    weapon: row.weapon,
    weaponDisplay: row.weaponDisplay,
    spec: row.spec,
    coefs: row.coefs,
    ctx,
    globals,
    isQuanJiao: row.isQuanJiao,
    trace,
  });
  // 由 deriveContext() 派生的中间量也补进链路，和 calcRow 的 13 步合并展示
  const coefs = row.coefs || {};
  trace.unshift(
    {
      key: "panelDefense", label: "面板防御力", value: ctx.panelDefense, digits: 0,
      formula: "(5×(招架等级 + 基本招架/2)×防御系数/120 + 经验^0.4 + 10)×(1.35 + 有效身法/200)×(1 + 经脉天赋防御加成/100) + 经脉属性防御加成",
      expr: `基础防御 ${num(ctx.baseDefense)} × (1 + ${num(ctx.talDef)}/100) + ${num(ctx.attrDef)} = ${num(ctx.panelDefense)}${ctx.forgotten ? "（被遗忘：天赋按遗忘前基础折算）" : ""}`,
    },
    {
      key: "maxNeili", label: "内力上限", value: ctx.maxNeili, digits: 0,
      formula: "11000×(2 + 0.01×有效根骨 + 0.003×有效臂力 + 0.003×有效身法) + 经脉属性内力加成",
      expr: `有效根骨 ${num(ctx.effectiveCon)} / 有效臂力 ${num(ctx.effectiveArmStrength)} / 有效身法 ${num(ctx.effectiveDex)} / 加成 ${num(ctx.neiliAttr)} → ${num(ctx.maxNeili)}`,
    },
    {
      key: "battleMeridian", label: "实战隐脉", value: ctx.battleMeridian, digits: 4,
      formula: "1 + (攻击隐脉 − 防御隐脉) × 0.8 × 0.0001",
      expr: `1 + (${num(ctx.atk?.atkMeridian)} − ${num(ctx.def?.defMeridian)}) × 0.8 × 0.0001 = ${num(ctx.battleMeridian)}`,
    },
    {
      key: "avgAtk", label: "招均攻击系数", value: coefs.avgAtk, digits: 4,
      formula: "Σ(各招式攻击系数 atk) ÷ 招式数",
      expr: `${coefs.count || 0} 条招式 → ${num(coefs.avgAtk)}${row.hasOffhand ? `；副手 ${num(coefs.offAvgAtk)}（合并时各自计算）` : ""}`,
    },
    {
      key: "avgDam", label: "招均附加伤害", value: coefs.avgDam, digits: 4,
      formula: "Σ(各招式附加伤害 dam) ÷ 招式数",
      expr: `${coefs.count || 0} 条招式 → ${num(coefs.avgDam)}${row.hasOffhand ? `；副手 ${num(coefs.offAvgDam)}（合并时各自计算）` : ""}`,
    },
  );
  const spec = row.spec || {};
  const multSum = Number(spec.finalAtkFactor) || 0;
  const combo = row.isQuanJiao ? QUANJIAO_COMBO_BONUS : 0;

  const head = el("div", { class: "dps-detail-head" }, [
    el("div", { class: "dps-detail-head-main" }, [
      el("div", { class: "dps-detail-head-name" }, row.name),
      el("div", { class: "dps-detail-head-sub" }, [
        `${row.weaponDisplay || row.weapon || "拳脚"} · ${row.family || "—"} · ${row.damageAttr || "—"}`,
        // 无副手时不显示占位文字；有副手时才在后面补充
        row.hasOffhand ? `　|　副手 ${row.offhandName || "—"}` : "",
      ].join("")),
    ]),
    el("div", { class: "dps-detail-head-dps" }, [
      el("strong", {}, num(row.dps, 0)),
      el("span", {}, "秒伤"),
    ]),
    el("div", { class: "dps-detail-chips" }, [
      chip("单次总伤", num(row.totalDamage, 0)),
      chip("命中率", pct(row.hitRate)),
      chip("单次帧数", `${num(row.frames, 0)}${row.rttFrames ? `（+${row.rttFrames}）` : ""}`),
      chip("回气速度", num(row.restore, 0)),
    ]),
  ]);

  // 1. 计算链路：公式常显，代入式折叠
  const steps = section("计算链路", "公式与结果常显，点击「代入当前值」展开算式", el("div", { class: "dps-detail-steps" },
    trace.map((t) => el("div", { class: "dps-detail-step" }, [
      el("div", { class: "dps-detail-step-head" }, [
        el("span", { class: "dps-detail-step-label" }, t.label),
        el("strong", { class: "dps-detail-step-val" }, stepValue(t)),
      ]),
      el("div", { class: "dps-detail-formula" }, t.formula),
      el("details", { class: "dps-detail-fold" }, [
        el("summary", {}, "代入当前值"),
        el("div", { class: "dps-detail-expr" }, t.expr),
      ]),
    ]))));

  // 2. 乘区与增益拆解
  const multRows = [];
  for (const s of spec.multSources || []) {
    multRows.push([
      s.name || s.label || s.code,
      s.kind === "def" ? "降对方防御" : "提升自身气血攻击",
      pct(s.probability),
      pct(s.coverage ?? 1),
      signed(s.effectiveMagnitude ?? 0),
      `${num(s.duration, 0)}s · 触发 ${pct(s.probability)}`,
    ]);
  }
  if (combo) {
    multRows.push(["左右互搏伤害加成", "固定加成", "—", "—", `+${num(combo, 2)}`, "拳脚固定项，不打折"]);
  }
  // 只列实际有值的项：没有流血 / 附伤时不显示占位零行
  if (Number(spec.addTrueDam) > 0) {
    multRows.push(["神兵 / 特性附伤", "即时附伤", "—", "—", num(spec.addTrueDam), "随最终伤害乘区一起放大"]);
  }
  if (Number(spec.addDotDam) > 0) {
    multRows.push(["持续伤害（流血）", "持续伤害", "—", "—", num(spec.addDotDam), "乘区外，不吃任何伤害加成"]);
  }
  // 没有生效的加速项就不展示占位零行
  if (Number(row.expectSpeed) !== 0) {
    multRows.push([
      "重量加速", "回气速度", "—", "—", signed(row.expectSpeed),
      row.weightTier || "—",
    ]);
  }
  if (Number(spec.speedInc) !== 0 || (spec.speedSources || []).length > 0) {
    multRows.push([
      "特性加速", "回气速度", "—", "—", signed(spec.speedInc || 0),
      `${(spec.speedSources || []).length} 条自身加速特性，按覆盖率折算后合计`,
    ]);
  }
  multRows.push([
    "实战隐脉", "独立乘区", "—", "—", signed((ctx.battleMeridian ?? 1) - 1),
    "只作用于气血伤害与上限伤害，不影响附伤 / 持续伤害",
  ]);
  const multipliers = section("伤害乘区与增益拆解", "所有来源加算，隐脉为独立乘区", el("div", {}, [
    table(["来源", "通道", "触发概率", "覆盖率", "折算贡献", "说明"], multRows),
    el("div", { class: "dps-detail-total" }, [
      el("span", {}, "最终伤害乘区 = 1 + Σ(降防 / 自身气血攻击 × 覆盖率) + 固定互搏"),
      el("strong", {}, `1 ${signed(multSum)} ${combo ? `+ ${num(combo, 2)}` : ""} = ${num(1 + multSum + combo)}`),
    ]),
    // 回气速度倍率放在最终伤害乘区汇总行下方（不属于伤害乘区，单独一行）
    el("div", { class: "dps-detail-total dps-detail-total-speed" }, [
      el("span", {}, `回气速度倍率 = 1 ${signed(row.expectSpeed || 0)} ${signed(spec.speedInc || 0)}`),
      el("strong", {}, `×${num(row.speedMult, 4)}`),
    ]),
  ]));

  // 3. 特性 buff 明细：以 allSpecs 为唯一来源，每条配置只出现一次（含未参与计算的），
  //    避免降防特性在「最终伤害乘区」和「减益」里重复列出。
  const buffRows = (spec.allSpecs || []).map((s) => [
    `${s.source ? `${s.source} · ` : ""}${s.name}`,
    s.used ? s.channel : `不参与计算${s.note ? `（${s.note}）` : ""}`,
    s.ct === 0 ? "常驻" : pct(s.probability),
    s.coverage == null ? "—" : pct(s.coverage),
    num(s.value),
    s.effect == null ? "—" : num(s.effect),
  ]);
  if (combo) {
    buffRows.push(["左右互搏伤害加成", "最终伤害乘区 · 固定加成", "固定", "—", num(combo, 2), `+${num(combo, 2)}`]);
  }
  const buffs = section("神兵 / 拳脚特性 buff 明细", "列出所有配置到的特性（含不影响伤害的），标注触发概率、覆盖率、效果值与折算后贡献",
    table(["特性 / 来源", "通道", "触发概率", "覆盖率", "效果值", "折算后贡献"], buffRows));

  // 4. 减益：与对比弹窗一致，只列降低对方输出的特性；晕迷按合并后展示
  const debuffRows = [];
  for (const d of spec.debuffs || []) {
    if (d.kind === "spd") {
      debuffRows.push([d.name || d.label, "体力恢复速度", pct(d.probability), pct(d.coverage ?? 1), `×${num(1 - d.magnitude, 3)}`]);
    } else if (d.kind === "atk") {
      debuffRows.push([d.name || d.label, "对方最终伤害乘区", pct(d.probability), pct(d.coverage ?? 1), signed(-d.magnitude)]);
    } else if (d.kind === "hit") {
      debuffRows.push([d.name || d.label, "命中力", pct(d.probability), pct(d.coverage ?? 1), `×${num(1 - d.magnitude, 3)}`]);
    }
  }
  const stun = mergeStunDebuffs(spec.debuffs || []);
  if (stun) {
    debuffRows.push([
      stun.count > 1 ? "晕迷（合并）" : "晕迷",
      "体力恢复速度（等效降攻速）",
      pct(stun.probability),
      "—",
      `概率 1−∏(1−pᵢ)，${num(stun.duration, 0)}s 不叠加`,
    ]);
  }
  const debuffs = section("施加给对方的减益", "只列降低对方输出的特性；等效降攻速需结合对方回体速度计算",
    table(["特性 / 来源", "作用通道", "触发概率", "覆盖率", "折算效果"], debuffRows));

  // 5. 参数快照
  const pairs = [
    ...ATK_FIELDS.map((f) => [`攻 · ${f.label}`, ctx.atk?.[f.key]]),
    ...DEF_FIELDS.map((f) => [`守 · ${f.label}`, ctx.def?.[f.key]]),
    ...GLOBAL_FIELDS.map((f) => [f.label, globals?.[f.key]]),
    ["副手", ctx.offhand?.name || "—"],
    ["互备开关", ctx.useComboOffhand ? "开启" : "关闭"],
    ["被遗忘", ctx.forgotten ? "开启" : "关闭"],
    ["部位系数", row.partFactor],
    ["重量档位", `${row.weightTier}（${pct(row.expectSpeed)}）`],
  ];
  const snapshot = section("参数快照", "本次计算使用的人物参数、全局常量与该行专属系数",
    el("div", { class: "dps-detail-param-grid" }, pairs.map(([label, value]) =>
      el("div", { class: "dps-detail-param" }, [
        el("span", {}, label),
        el("strong", {}, typeof value === "number" ? num(value, 2) : String(value ?? "—")),
      ]))));

  const modal = new Modal({ title: "武学秒伤 · 计算详情", size: "lg" });
  modal.setBody(el("div", { class: "dps-detail-modal" }, [
    head, steps, multipliers, buffs, debuffs, snapshot,
  ]));
  modal.setFooter([{ text: "关闭", variant: "btn-primary", onClick: () => modal.close() }]);
  modal.show();
}
