// 秒伤计算页 - 两行对比弹窗
// 选中两行互相施加神兵减益后重算全部列，并列出减益生效明细。
// 展示层全程使用「武学名 · 神兵」全称，不再出现 A / B 代号；计算逻辑不变。
import { el } from "../utils/dom.js";
import { Modal } from "../components/Modal.js";
import { RESULT_COLUMNS } from "../data/dpsConstants.js";
import { calcCompare } from "../core/dpsCalc.js";

function fmt(value, col, row) {
  if (value == null || value === "") return "—";
  if (col.type === "text") return String(value);
  if (!Number.isFinite(value)) return "—";
  // 耗内速度：括号里显示该行当前加力值（平衡后会是虚拟加力值）
  if (col.key === "neiliSpeed" && Number.isFinite(row?.powerValue)) {
    return `${value.toLocaleString("zh-CN", { minimumFractionDigits: 0, maximumFractionDigits: col.digits ?? 0 })}（${Math.round(row.powerValue)}）`;
  }
  switch (col.type) {
    case "framesRtt": {
      const df = row?.rttFrames ?? 0;
      return df > 0 ? `${Math.round(value)}（+${df}）` : String(Math.round(value));
    }
    case "pct":
      return `${(value * 100).toFixed(col.digits ?? 2)}%`;
    case "int":
      return String(Math.round(value));
    case "signedPct":
      return `${value >= 0 ? "+" : ""}${(value * 100).toFixed(col.digits ?? 0)}%`;
    case "signed":
      return `${value >= 0 ? "+" : ""}${value.toFixed(col.digits ?? 3)}`;
    case "num":
      return value.toLocaleString("zh-CN", {
        minimumFractionDigits: 0,
        maximumFractionDigits: col.digits ?? 1,
      });
    default:
      return String(value);
  }
}

function deltaText(before, after, col) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return "—";
  const d = after - before;
  if (Math.abs(d) < 1e-9) return "—";
  const sign = d > 0 ? "+" : "";
  const digits = col.digits ?? 1;
  if (col.type === "pct") return `${sign}${(d * 100).toFixed(digits)}%`;
  if (col.type === "int" || col.type === "framesRtt") return `${sign}${Math.round(d).toLocaleString("zh-CN")}`;
  if (col.type === "signedPct") return `${sign}${(d * 100).toFixed(col.digits ?? 0)}%`;
  if (col.type === "signed") return `${sign}${d.toFixed(digits)}`;
  const absText = Math.abs(d).toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  let text = `${d > 0 ? "+" : "-"}${absText}`;
  if (before !== 0 && Math.abs(d / before) >= 0.0001) {
    text += ` (${sign}${((d / before) * 100).toFixed(1)}%)`;
  }
  return text;
}

// 变化方向：用于变化列与头部卡片变化标签的着色
function deltaDir(before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return "";
  const d = after - before;
  if (Math.abs(d) < 1e-9) return "";
  return d > 0 ? "is-up" : "is-down";
}

function pctDelta(before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return { text: "—", dir: "" };
  const d = after - before;
  if (Math.abs(d) < 1e-9 || before === 0) return { text: "—", dir: d > 0 ? "is-up" : "is-down" };
  return {
    text: `${d > 0 ? "+" : "-"}${(Math.abs(d / before) * 100).toFixed(1)}%`,
    dir: d > 0 ? "is-up" : "is-down",
  };
}

const weaponLabel = (row) => row.weaponDisplay || row.weapon || "拳脚";
const fullName = (row) => `${row.name} · ${weaponLabel(row)}`;
const DPS_COL = Object.freeze({ type: "num", digits: 0 });

function headCard(row, result, healDps = 0, healSources = []) {
  const beforeText = fmt(row.dps, DPS_COL, row);
  // 「对比后」的秒伤含恢复气血折算（按确认只加在对比后，主表与原始值不变）
  const afterText = fmt(result.dps, DPS_COL, result);
  const change = pctDelta(row.dps, result.dps);
  const diff = result.dps - row.dps;
  // 大数字固定展示「对比后」，下方拆成 原始 / 变化值 / 变化百分比 三项
  const hasChange = Number.isFinite(diff) && Math.abs(diff) >= 1e-9;
  const diffText = hasChange
    ? `${diff > 0 ? "+" : "-"}${Math.abs(diff).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`
    : "持平";
  const healLine = healDps > 0
    ? el("div", {
        class: "dps-compare-heal-line",
        title: healSources.length
          ? `恢复气血特性：${healSources.map((s) => s.name).join("、")}`
          : "恢复气血折算",
      }, [
        el("span", { class: "dps-compare-heal-tag" }, "回血折算"),
        el("span", { class: "dps-compare-heal-value" }, `+${fmt(healDps, DPS_COL, result)} 秒伤`),
      ])
    : null;
  return el("div", { class: "dps-compare-side" }, [
    el("div", { class: "dps-compare-side-name" }, row.name),
    el("div", { class: "dps-compare-side-sub" }, [
      `神兵 ${weaponLabel(row)}`,
      `门派 ${row.family || "—"}`,
      `伤害属性 ${row.damageAttr || "—"}`,
    ].join(" · ")),
    el("div", { class: "dps-compare-side-metric" }, [
      el("span", { class: "dps-compare-side-num" }, afterText),
      el("span", { class: "dps-compare-side-unit" }, "秒伤 · 对比后"),
    ]),
    el("div", { class: "dps-compare-side-change" }, [
      el("span", { class: "dps-compare-side-base" }, `原始 ${beforeText}`),
      hasChange
        ? el("span", { class: `dps-compare-side-diff ${change.dir}` }, `变化 ${diffText}`)
        : el("span", { class: "dps-compare-side-base" }, `变化 ${diffText}`),
      hasChange ? el("span", { class: `dps-compare-change-tag ${change.dir}` }, change.text) : null,
    ]),
    healLine,
  ]);
}

function detailList(title, subtitle, details) {
  const nf = (v, digits = 4) => Number.isFinite(v)
    ? Number(Number(v).toFixed(digits)).toLocaleString("en-US", { maximumFractionDigits: digits })
    : "—";
  const pf = (v, digits = 2) => Number.isFinite(v) ? `${nf(v * 100, digits)}%` : "—";
  const stunCalcOf = (d) => {
    const p = d.stunParts;
    if (d.kind !== "stun" || !p) return null;
    const sources = (d.stunSources || []).join("；");
    return el("details", { class: "dps-debuff-calc-fold" }, [
      el("summary", {}, "展开影响因素与计算方法"),
      el("div", { class: "dps-debuff-calc" }, [
        `影响因素：合并触发 ${pf(p.p)}（${sources || "—"}） · 持续 ${nf(p.D, 2)}s`,
      `施加方：回体速度 ${nf(p.AAa)} · 有效体力消耗 ${nf(p.effLa)} · 命中率 ${pf(p.hitA)}`,
      `对方：回体速度 ${nf(p.AAb)} · 单次消耗体力 L=${nf(p.Lb)}`,
      `λ = 触发概率 × (施加方回体 ÷ 有效体力消耗) × 命中率 = ${nf(p.p)} × (${nf(p.AAa)} ÷ ${nf(p.effLa)}) × ${nf(p.hitA)} = ${nf(p.lambda, 6)}`,
      `E = 100 − L/2 = 100 − ${nf(p.Lb)} / 2 = ${nf(p.Eclear)}`,
      `停手率 = 1 − exp(−λ × D) = 1 − exp(−${nf(p.lambda, 6)} × ${nf(p.D, 2)}) = ${pf(p.stopRate)}`,
      `清空率 = λ × E ÷ 对方回体 = ${nf(p.lambda, 6)} × ${nf(p.Eclear)} ÷ ${nf(p.AAb)} = ${pf(p.clearRate)}`,
        `等效降攻速 = 停手率 + 清空率 = ${pf(p.stopRate)} + ${pf(p.clearRate)} = ${pf(p.rate)}`,
      ].join("\n")),
    ]);
  };
  const rows = details.length
    ? details.map((d) => {
        const labelText = d.label || d.name || "减益";
        const tag = d.kind === "stun"
          ? `触发 ${((d.probability ?? 0) * 100).toFixed(0)}%`
          : d.kind === "combo"
            ? "固定"
            : `覆盖 ${((d.coverage ?? 1) * 100).toFixed(1)}%`;
        // 覆盖率/触发率已做成右侧标签，效果文案里重复的括号去掉
        const effect = String(d.effect || "")
          .replace(/（(?:覆盖|触发)\s*[\d.]+%）/g, "")
          .trim();
        const desc = [d.name !== labelText ? d.name : null, d.target, effect]
          .filter(Boolean)
          .join(" · ");
        return el("div", { class: "dps-debuff-row" }, [
          el("div", { class: "dps-debuff-row-top" }, [
            el("span", { class: "dps-debuff-label" }, labelText),
            el("span", { class: "dps-debuff-tag" }, tag),
          ]),
          el("div", { class: "dps-debuff-desc" }, desc),
          stunCalcOf(d),
        ]);
      })
    : [el("div", { class: "dps-debuff-empty" }, "该行没有降低对方输出的特性")];
  return el("div", { class: "dps-debuff-block" }, [
    el("div", { class: "dps-debuff-head" }, [
      el("strong", {}, title),
      el("span", { class: "text-muted text-sm" }, subtitle),
    ]),
    ...rows,
  ]);
}

const COMPARE_NOTES = Object.freeze([
  ["减益映射", "明细只列降低对方输出的特性：降攻速 → 压低对方体力恢复；降命中 → 压低对方命中力；降攻击/降气血伤害能力 → 对方最终伤害乘区的加算负项。降招架/闪避仍计算为提升自身命中，降防御与左右互搏等自身增益仍计入主表，但不进本明细。"],
  ["最终伤害乘区", "1 + Σ(降对方防御 + 提升自身气血攻击能力，各自乘泊松覆盖率) + 拳脚固定 0.1 左右互搏 + 对比时对方乘区负项。所有来源加算，不连乘也不取最大；附伤与气血/上限伤害一起进乘区，隐脉是独立乘区且只影响气血伤害与上限伤害。"],
  ["覆盖率", "λ = 触发概率 × (回体速度 ÷ 含RTT有效出手消耗) × 命中率，u = 1 − exp(−λ × 持续时间)。所有触发类幅度按各自 u 折算，出手频率用含加速的最终值迭代一次收敛；固定 0.1 左右互搏不打折。"],
  ["持续伤害", "持续类伤害（软剑流血、拳脚特性流血等，duration>0）按触发概率折算期望后单独加在乘区之外，不吃最终伤害乘区、隐脉等任何伤害加成。"],
  ["晕迷", "同一次攻击触发的多条晕迷先合并：p = 1 − ∏(1 − pᵢ)，持续时间取最长（不叠加），再用合并后的 p 算等效降攻速。体力在 [100−L, 100] 循环，平均剩余 = 100 − L/2；停手用泊松覆盖率 1 − exp(−λD)，体力清空按触发次数线性累计 λ × (100−L/2) ÷ 对方回体速度。"],
  ["口径", "「原始」为未施加任何对比减益的打桩值，「对比后」为双方互相施加减益后的重算值；主表已含降目标防御与互搏加成，降目标攻速类不重复计入；截脉、定身不参与计算。"],
  ["恢复气血", "仅 arg1=qi 且作用于自己的神兵 / 拳脚特性参与，回复内力不计。按附伤同通道折算每次攻击期望回血，再乘出手频率与命中率得到秒伤增量；按确认只加在「对比后」的秒伤（卡片大数字与表格秒伤行），主表与「原始」不变，卡片下方用蓝色单独标出回血贡献值。"],
]);

export function showDpsCompareModal(rowA, rowB, ctx, globals) {
  const {
    resultA, resultB, detailsA, detailsB,
    healDpsA = 0, healDpsB = 0, healSourcesA = [], healSourcesB = [],
  } = calcCompare(rowA, rowB, ctx, globals);
  // 只把回血折算加到「对比后」的秒伤上，其它指标保持重算原值
  const displayA = { ...resultA, dps: resultA.dps + healDpsA };
  const displayB = { ...resultB, dps: resultB.dps + healDpsB };
  const modal = new Modal({ title: "武学秒伤对比", size: "lg" });
  const nameA = fullName(rowA);
  const nameB = fullName(rowB);

  const head = el("div", { class: "dps-compare-head" }, [
    headCard(rowA, displayA, healDpsA, healSourcesA),
    el("div", { class: "dps-compare-vs" }, "VS"),
    headCard(rowB, displayB, healDpsB, healSourcesB),
  ]);

  // 对照表：两侧镜像，把「对比后」都放到紧邻中线，方便直接对照。
  // A：变化 - 原始 - 对比后 ｜ B：对比后 - 原始 - 变化
  // 某一侧的「变化」整列都没有数字时，该侧省略这一列（表头 colspan 同步缩减）。
  const numericCols = RESULT_COLUMNS.filter((c) => c.type !== "text");
  const noDelta = (row, result) => numericCols.every(
    (c) => deltaText(row[c.key], result[c.key], c) === "—",
  );
  const showDeltaA = !noDelta(rowA, displayA);
  const showDeltaB = !noDelta(rowB, displayB);
  const colsA = [...(showDeltaA ? ["delta"] : []), "base", "after"];
  const colsB = ["after", "base", ...(showDeltaB ? ["delta"] : [])];
  const colLabel = { base: "原始", after: "对比后", delta: "变化" };

  const table = el("table", { class: "passive-table calc-table dps-compare-table" });
  // 固定列宽：指标列定宽、变化列稍宽，其余数值列等宽，保证居中后视觉整齐
  const allCols = [...colsA, ...colsB];
  table.appendChild(el("colgroup", {}, [
    el("col", { class: "dps-compare-metric-col" }),
    ...allCols.map((k) => el("col", { class: k === "delta" ? "dps-compare-delta-col" : "" })),
  ]));
  const subHead = (kinds, firstDivider = false) => kinds.map((k, i) =>
    el("th", { class: `num${firstDivider && i === 0 ? " dps-compare-col-b" : ""}` }, colLabel[k]),
  );
  const thead = el("thead", {}, [
    el("tr", {}, [
      el("th", { class: "dps-compare-metric-head", rowspan: "2" }, "指标"),
      el("th", { class: "dps-compare-group-a", colspan: String(colsA.length) }, nameA),
      el("th", { class: "dps-compare-group-b dps-compare-col-b", colspan: String(colsB.length) }, nameB),
    ]),
    el("tr", {}, [
      ...subHead(colsA),
      ...subHead(colsB, true),
    ]),
  ]);
  // 原始列弱化、对比后列加重，变化列做成小色块；无变化时只留一个淡「—」
  const valueCell = (value, col, row, kind, extra = "") =>
    el("td", { class: `num ${kind}${extra ? ` ${extra}` : ""}` }, fmt(value, col, row));
  const deltaCell = (before, after, col) => {
    const text = deltaText(before, after, col);
    const dir = deltaDir(before, after);
    return el("td", { class: `num dps-delta ${dir} ${text === "—" ? "is-none" : "is-set"}` },
      text === "—"
        ? [el("span", { class: "dps-delta-none" }, "—")]
        : [el("span", { class: `dps-delta-pill ${dir}` }, text)]);
  };
  const makeCell = (col, kind, row, result, extra = "") => {
    if (kind === "delta") return deltaCell(row[col.key], result[col.key], col);
    const isBase = kind === "base";
    return valueCell(
      isBase ? row[col.key] : result[col.key],
      col, isBase ? row : result,
      isBase ? "dps-compare-base" : "dps-compare-after", extra,
    );
  };
  const tbody = el("tbody", {});
  for (const col of numericCols) {
    const tds = [
      ...colsA.map((k) => makeCell(col, k, rowA, displayA)),
      ...colsB.map((k, i) => makeCell(col, k, rowB, displayB, i === 0 ? "dps-compare-col-b" : "")),
    ];
    tbody.appendChild(el("tr", { class: col.accent ? "dps-compare-accent" : "" }, [
      el("td", {}, col.label), ...tds,
    ]));
  }
  table.appendChild(thead);
  table.appendChild(tbody);

  const body = el("div", { class: "dps-compare-body" }, [
    head,
    el("div", { class: "dps-compare-table-wrap" }, [table]),
    el("div", { class: "dps-debuff-grid" }, [
      detailList(`${nameA} → ${nameB}`, `${weaponLabel(rowA)} 的特性`, detailsA),
      detailList(`${nameB} → ${nameA}`, `${weaponLabel(rowB)} 的特性`, detailsB),
    ]),
    el("details", { class: "calc-formula dps-compare-notes" }, [
      el("summary", {}, `对比计算说明（${COMPARE_NOTES.length} 条口径）`),
      el("div", { class: "dps-compare-note-list" }, COMPARE_NOTES.map(([title, text]) =>
        el("div", { class: "dps-compare-note" }, [
          el("span", { class: "dps-compare-note-title" }, title),
          el("span", {}, text),
        ]),
      )),
    ]),
  ]);

  modal.setBody(body);
  modal.setFooter([{ text: "关闭", variant: "btn-primary", onClick: () => modal.close() }]);
  modal.show();
}
