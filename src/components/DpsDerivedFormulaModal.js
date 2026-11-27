// 秒伤计算页 - 「当前派生量」的计算公式说明弹窗
// 公式与代入算式直接取自 deriveContext() 的派生上下文，保证与页面显示值同源。
import { el } from "../utils/dom.js";
import { formatChineseNumber } from "../utils/format.js";
import { Modal } from "./Modal.js";

const f = (v, d = 4) => {
  if (!Number.isFinite(v)) return "—";
  return Number(v.toFixed(d)).toLocaleString("zh-CN", { maximumFractionDigits: d });
};

const p = (label, v, d = 4) => [label, f(v, d)];

// 副手招式均值：完整精度展示，只去掉 IEEE754 浮点尾噪声
const g = (v) => (Number.isFinite(v) ? String(Number(v.toPrecision(12))) : "—");
const EMPTY_OFFHAND = {
  name: "—", id: "", family: "", count: 0, moves: [], sumAtk: 0, sumDam: 0, avgAtk: 0, avgDam: 0,
};
const off = (c) => c.offhand || EMPTY_OFFHAND;
const sumExpr = (vals) => {
  if (!vals.length) return "0（无招式数据）";
  return vals.length > 12
    ? `${vals.slice(0, 12).map(g).join(" + ")} + …（共 ${vals.length} 项）`
    : vals.map(g).join(" + ");
};
const offParams = (c) => [
  ["当前副手", off(c).name],
  ["副手 id", off(c).id || "—"],
  ["门派", off(c).family || "—"],
  ["招式数", String(off(c).count)],
];

/**
 * 每项：
 *  label    卡片标题
 *  digits   结果展示精度（与卡片一致，统一取整为 0 位）
 *  formula  符号公式（多行）
 *  params   当前参数取值
 *  calc     把当前值代入公式后的算式（多行）
 *  result   最终值
 */
const TRACES = {
  effectiveArmStrength: {
    label: "有效臂力",
    digits: 0,
    formula: ["有效臂力 = 先天臂力 + 基本拳脚 / 20"],
    params: (c) => [p("先天臂力", c.atk.innateStr), p("基本拳脚", c.atk.basicQuanJiao)],
    calc: (c) => [
      `有效臂力 = ${f(c.atk.innateStr)} + ${f(c.atk.basicQuanJiao)} / 20 = ${f(c.effectiveArmStrength, 1)}`,
    ],
    result: (c) => c.effectiveArmStrength,
  },

  prepSkillLevel: {
    label: "准备武学等级",
    digits: 0,
    formula: ["准备武学等级 = 武学等级 + 对应基础武学等级 / 2"],
    params: (c) => [p("武学等级", c.atk.skillLevel), p("对应基础武学等级", c.atk.baseSkillLevel)],
    calc: (c) => [
      `准备武学等级 = ${f(c.atk.skillLevel)} + ${f(c.atk.baseSkillLevel)} / 2 = ${f(c.prepSkillLevel, 0)}`,
    ],
    result: (c) => c.prepSkillLevel,
  },

  characterExp: {
    label: "人物经验",
    digits: 0,
    formula: ["人物经验 = (人物等级 + 4)³ / 10 + 1"],
    params: (c) => [p("人物等级", c.atk.level)],
    calc: (c) => [
      `人物经验 = (${f(c.atk.level)} + 4)³ / 10 + 1 = ${f(Math.pow(c.atk.level + 4, 3), 0)} / 10 + 1 = ${f(c.characterExp, 0)}`,
    ],
    result: (c) => c.characterExp,
    // 卡片按中文大数单位显示（亿 / 万）
    resultText: (c) => formatChineseNumber(c.characterExp),
  },

  effectiveDex: {
    label: "有效身法",
    digits: 0,
    formula: ["有效身法 = 先天身法 + 基础轻功 / 20"],
    params: (c) => [p("先天身法", c.atk.innateDex), p("基础轻功", c.atk.basicQinggong)],
    calc: (c) => [
      `有效身法 = ${f(c.atk.innateDex)} + ${f(c.atk.basicQinggong)} / 20 = ${f(c.effectiveDex, 1)}`,
    ],
    result: (c) => c.effectiveDex,
  },

  panelDefense: {
    label: "面板防御力",
    digits: 0,
    formula: [
      "面板防御力 = (5 × (招架等级 + 基本招架 / 2) × 防御系数 / 120 + 防守方人物经验 ^ 0.4 + 10) × (1.35 + 防守方有效身法 / 200) × (1 + 经脉天赋防御加成 / 100) + 经脉属性防御加成",
    ],
    params: (c) => [
      p("防守方人物等级", c.def.level),
      p("防守方人物经验（派生）", c.defExp, 0),
      p("招架等级（生效值）", c.effectiveDef.parryLevel),
      p("基本招架", c.def.basicParry),
      p("防御系数（生效值）", c.effectiveDef.defFactor),
      p("防守方有效身法（派生）", c.defEffectiveDex),
      p("经脉天赋防御加成（%）", c.talDef),
      p("经脉属性防御加成", c.attrDef),
      ["防守方被遗忘", c.forgotten ? "开启" : "关闭"],
    ],
    calc: (c) => {
      const d = c.effectiveDef;
      const lines = [
        `防守方人物经验 = (${f(c.def.level)} + 4)³ / 10 + 1 = ${f(c.defExp, 0)}`,
        `经验项 = ${f(c.defExp, 0)} ^ 0.4 = ${f(c.defExpTerm)}`,
        `身法项 = 1.35 + ${f(c.defEffectiveDex)} / 200 = ${f(c.dexTerm)}`,
        `基础防御 = (5 × (${f(d.parryLevel)} + ${f(c.def.basicParry)} / 2) × ${f(d.defFactor)} / 120 + ${f(c.defExpTerm)} + 10) × ${f(c.dexTerm)} = ${f(c.baseDefense)}`,
      ];
      if (c.forgotten) {
        lines.push(
          `遗忘前基础防御 = (5 × (${f(c.def.parryLevel)} + ${f(c.def.basicParry)} / 2) × ${f(c.def.defFactor)} / 120 + ${f(c.defExpTerm)} + 10) × ${f(c.dexTerm)} = ${f(c.baseDefenseOriginal)}`,
          `面板防御力 = ${f(c.baseDefense)} + ${f(c.baseDefenseOriginal)} × ${f(c.talDef)} / 100 + ${f(c.attrDef)} = ${f(c.panelDefense, 1)}`,
        );
      } else {
        lines.push(
          `面板防御力 = ${f(c.baseDefense)} × (1 + ${f(c.talDef)} / 100) + ${f(c.attrDef)} = ${f(c.panelDefense, 1)}`,
        );
      }
      return lines;
    },
    result: (c) => c.panelDefense,
  },

  parryPower: {
    label: "招架力",
    digits: 0,
    formula: ["招架力 = (招架等级 + 基本招架 / 2) × 15 × 招架系数 / 200"],
    params: (c) => [
      p("招架等级", c.def.parryLevel),
      p("基本招架", c.def.basicParry),
      p("招架系数", c.def.parryFactor),
    ],
    calc: (c) => [
      `招架力 = (${f(c.def.parryLevel)} + ${f(c.def.basicParry)} / 2) × 15 × ${f(c.def.parryFactor)} / 200 = ${f(c.parryPower, 1)}`,
    ],
    result: (c) => c.parryPower,
  },

  dodgePower: {
    label: "闪避力",
    digits: 0,
    formula: [
      "防守方人物经验 = (防守方人物等级 + 4)³ / 10 + 1",
      "防守方有效身法 = 先天身法 + 基础轻功 / 20",
      "闪避力 = ((轻功等级 + 基本轻功 / 2) × 0.012 × 闪避系数 + 10 + 0.2 × √(防守方人物经验)) × (1.6 + 0.01 × 防守方有效身法)",
    ],
    params: (c) => [
      p("防守方人物等级", c.def.level),
      p("先天身法", c.def.innateDex),
      p("基础轻功", c.def.basicQinggong),
      p("轻功等级", c.def.qinggongLevel),
      p("闪避系数", c.def.dodgeFactor),
    ],
    calc: (c) => [
      `防守方人物经验 = (${f(c.def.level)} + 4)³ / 10 + 1 = ${f(c.defExp, 0)}`,
      `防守方有效身法 = ${f(c.def.innateDex)} + ${f(c.def.basicQinggong)} / 20 = ${f(c.defEffectiveDex)}`,
      `闪避力 = ((${f(c.def.qinggongLevel)} + ${f(c.def.basicQinggong)} / 2) × 0.012 × ${f(c.def.dodgeFactor)} + 10 + 0.2 × √${f(c.defExp, 0)}) × (1.6 + 0.01 × ${f(c.defEffectiveDex)}) = ${f(c.dodgePower, 1)}`,
    ],
    result: (c) => c.dodgePower,
  },

  baseRestore: {
    label: "基础体力恢复速度",
    digits: 0,
    formula: ["基础体力恢复速度 = MIN((有效身法 + 550) × (攻速系数 + 80) / 1140, 150)"],
    params: (c) => [p("有效身法（派生）", c.effectiveDex), p("攻速系数", c.atk.atkSpdFactor)],
    calc: (c) => {
      const raw = ((c.effectiveDex + 550) * (c.atk.atkSpdFactor + 80)) / 1140;
      return [
        `基础体力恢复速度 = MIN((${f(c.effectiveDex)} + 550) × (${f(c.atk.atkSpdFactor)} + 80) / 1140, 150) = MIN(${f(raw)}, 150) = ${f(c.baseRestore, 2)}`,
      ];
    },
    result: (c) => c.baseRestore,
  },

  battleMeridian: {
    label: "实战隐脉",
    digits: 0,
    formula: ["实战隐脉 = 1 + (攻击隐脉 − 防御隐脉) × 0.8 × 0.0001"],
    params: (c) => [p("攻击隐脉", c.atk.atkMeridian), p("防御隐脉", c.def.defMeridian)],
    calc: (c) => [
      `实战隐脉 = 1 + (${f(c.atk.atkMeridian)} − ${f(c.def.defMeridian)}) × 0.8 × 0.0001 = ${f(c.battleMeridian, 4)}`,
    ],
    result: (c) => c.battleMeridian,
  },

  offAvgAtk: {
    label: "招式攻击系数（副手）",
    digits: 2,
    formula: [
      "副手招式攻击系数 = Σ(副手各招式的攻击系数 atk) ÷ 副手招式数",
      "底层按完整精度计算，显示保留 2 位小数",
    ],
    params: (c) => offParams(c),
    calc: (c) => {
      const o = off(c);
      return [
        `Σatk = ${sumExpr(o.moves.map((m) => m.atk))} = ${g(o.sumAtk)}`,
        `招式攻击系数 = ${g(o.sumAtk)} / ${o.count || 1} = ${g(o.avgAtk)} ≈ ${o.avgAtk.toFixed(2)}`,
      ];
    },
    result: (c) => off(c).avgAtk,
    resultText: (c) => off(c).avgAtk.toFixed(2),
  },

  offAvgDam: {
    label: "招式附加伤害（副手）",
    digits: 2,
    formula: [
      "副手招式附加伤害 = Σ(副手各招式的附加伤害 dam) ÷ 副手招式数",
      "底层按完整精度计算，显示保留 2 位小数",
    ],
    params: (c) => offParams(c),
    calc: (c) => {
      const o = off(c);
      return [
        `Σdam = ${sumExpr(o.moves.map((m) => m.dam))} = ${g(o.sumDam)}`,
        `招式附加伤害 = ${g(o.sumDam)} / ${o.count || 1} = ${g(o.avgDam)} ≈ ${o.avgDam.toFixed(2)}`,
      ];
    },
    result: (c) => off(c).avgDam,
    resultText: (c) => off(c).avgDam.toFixed(2),
  },
};

export const DERIVED_TRACE_KEYS = Object.keys(TRACES);

function section(title, lines, extraClass = "") {
  return el("div", { class: "dps-formula-sec" }, [
    el("div", { class: "dps-formula-sec-title" }, title),
    el(
      "div",
      { class: `dps-formula-lines ${extraClass}`.trim() },
      lines.map((line) => el("div", { class: "dps-formula-line" }, line)),
    ),
  ]);
}

// 当前参数取值：沿用项目的卡片式键值网格（同 .stats-grid / .dps-derived-item 视觉）
function paramGrid(pairs) {
  return el(
    "div",
    { class: "dps-param-grid" },
    pairs.map(([label, value]) =>
      el("div", { class: "dps-param-item" }, [
        el("div", { class: "dps-param-label" }, label),
        el("div", { class: "dps-param-value" }, value),
      ])),
  );
}

export function showDerivedFormulaModal(ctx, key) {
  const t = TRACES[key];
  if (!t || !ctx) return;
  const result = t.result(ctx);
  const resultText = t.resultText
    ? t.resultText(ctx)
    : Number.isFinite(result)
      ? result.toLocaleString("zh-CN", { maximumFractionDigits: t.digits })
      : "—";
  const body = el("div", { class: "dps-formula-modal" }, [
    section("计算公式", t.formula),
    section("代入当前参数", t.calc(ctx), "is-sub"),
    el("div", { class: "dps-formula-result" }, [
      el("span", {}, "计算结果"),
      el("strong", {}, resultText),
    ]),
    el("div", { class: "dps-formula-sec" }, [
      el("div", { class: "dps-formula-sec-title" }, "当前参数取值"),
      paramGrid(t.params(ctx)),
    ]),
  ]);

  const modal = new Modal({ title: `${t.label} · 计算说明`, size: "md" });
  modal.setBody(body);
  modal.setFooter([{ text: "关闭", variant: "btn-primary", onClick: () => modal.close() }]);
  modal.show();
}
