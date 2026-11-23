// PVP 攻击间隔计算页
// 公式与默认值来自《攻速帧数转换计算器 v1.0》
import "../styles/main.css";
import { initHeader } from "../components/Header.js";
import { el, clearChildren } from "../utils/dom.js";
import { toast } from "../components/Toast.js";

const STORAGE_KEY = "pvp_calc_config_v2";
const PVP_FPS = 40;
const PVE_FPS = 30;
const RATE_CAP = 150;
const SCAN_LIMIT = 260;

const DEFAULTS = Object.freeze({
  innateDex: 55,
  basicQinggong: 1100,
  meridianDex: 0,
  qinggongAtkSpd: 94,
  windup: 1.58,
  atkSpdBuff: 0.2,
  tiliMax: 100,
  scanMin: 10,
  scanMax: 260,
  metric: "pvp",
  showAll: false,
  targetFrames: 18,
});

const INPUT_KEYS = [
  "innateDex",
  "basicQinggong",
  "meridianDex",
  "qinggongAtkSpd",
  "windup",
  "atkSpdBuff",
  "tiliMax",
  "scanMin",
  "scanMax",
];

let state = { ...DEFAULTS };
const inputs = {};
let renderTimer = null;
let lastSeries = [];
let lastTable = null;

/* ==================== 计算 ==================== */

function calcAt(dex, cfg) {
  const effectiveDex =
    dex + cfg.basicQinggong / 20 + cfg.meridianDex / 2;
  const baseRate = Math.min(
    ((effectiveDex + 550) * (cfg.qinggongAtkSpd + 80)) / 1140,
    RATE_CAP,
  );
  const rate = baseRate * (1 + cfg.atkSpdBuff);
  const cost = (cfg.windup / 3) * 100;
  const costCeil = Math.ceil(cost);
  const segments =
    costCeil > 0 ? Math.floor(cfg.tiliMax / costCeil) : 0;
  const pvp = rate > 0 ? Math.ceil(cost / (rate / PVP_FPS)) : null;
  const pve =
    rate > 0 ? Math.ceil((cost * segments) / (rate / PVE_FPS)) : null;
  return { dex, effectiveDex, baseRate, rate, cost, segments, pvp, pve };
}

/* ==================== 格式化 ==================== */

function fmt(v, digits = 2) {
  if (v == null || !Number.isFinite(v)) return "—";
  return String(Number(v.toFixed(digits)));
}

function fmtInt(v) {
  if (v == null || !Number.isFinite(v)) return "—";
  return String(Math.round(v));
}

function rangeText(a, b, formatter) {
  if (a === b) return formatter(a);
  return `${formatter(a)} – ${formatter(b)}`;
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

/* ==================== 输入读取 ==================== */

function readNumber(key) {
  const raw = inputs[key]?.value?.trim();
  if (raw === "" || raw == null) return state[key];
  const n = Number(raw);
  return Number.isFinite(n) ? n : state[key];
}

function readTargetFrames() {
  const raw = inputs.targetFrames?.value?.trim();
  if (raw === "" || raw == null) return state.targetFrames;
  const n = Number(raw);
  return Number.isFinite(n) ? n : state.targetFrames;
}

function readState() {
  const next = {
    innateDex: clamp(readNumber("innateDex"), 0, 500),
    basicQinggong: readNumber("basicQinggong"),
    meridianDex: readNumber("meridianDex"),
    qinggongAtkSpd: readNumber("qinggongAtkSpd"),
    windup: readNumber("windup"),
    atkSpdBuff: readNumber("atkSpdBuff"),
    tiliMax: readNumber("tiliMax"),
    scanMin: clamp(Math.round(readNumber("scanMin")), 0, SCAN_LIMIT),
    scanMax: clamp(Math.round(readNumber("scanMax")), 0, SCAN_LIMIT),
    metric: state.metric,
    showAll: !!inputs.showAll?.checked,
    targetFrames: readTargetFrames(),
  };
  if (next.scanMax < next.scanMin) next.scanMax = next.scanMin;
  state = { ...state, ...next };
}

/* ==================== 本地存储 ==================== */

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== "object") return;
    state = { ...DEFAULTS, ...saved };
    if (!["pvp", "pve"].includes(state.metric)) state.metric = "pvp";
    state.showAll = !!state.showAll;
    [...INPUT_KEYS, "targetFrames"].forEach((key) => {
      const n = Number(state[key]);
      state[key] = Number.isFinite(n) ? n : DEFAULTS[key];
    });
    state.scanMin = clamp(Math.round(state.scanMin), 0, SCAN_LIMIT);
    state.scanMax = clamp(Math.round(state.scanMax), 0, SCAN_LIMIT);
    if (state.scanMax < state.scanMin) {
      state.scanMax = state.scanMin;
    }
  } catch {
    state = { ...DEFAULTS };
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 本地存储不可用时忽略
  }
}

/* ==================== 页面构建 ==================== */

function numberField(labelText, key, opts = {}) {
  const input = el("input", {
    id: `pvp-${key}`,
    type: "number",
    value: String(DEFAULTS[key]),
    step: opts.step == null ? 1 : String(opts.step),
    min: opts.min == null ? null : String(opts.min),
    max: opts.max == null ? null : String(opts.max),
    inputmode: "decimal",
  });
  input.addEventListener("input", scheduleRender);
  input.addEventListener("change", scheduleRender);
  inputs[key] = input;

  const control = el("div", { class: "input-with-unit" }, [
    input,
    opts.unit ? el("span", { class: "field-unit" }, opts.unit) : null,
  ]);

  return el("div", { class: "calc-field" }, [
    el("label", { for: input.id }, labelText),
    control,
  ]);
}

function formulaDetails() {
  return el("details", { class: "calc-formula" }, [
    el("summary", {}, "计算公式"),
    el("div", { class: "calc-formula-list" }, [
      el("div", {}, "等效身法 = 先天身法 + 基本轻功等级 ÷ 20 + 经脉后天身法加成 ÷ 2"),
      el("div", {}, "基本体力恢复速度 = MIN((等效身法 + 550) × (轻功攻速系数 + 80) ÷ 1140, 150)"),
      el("div", {}, "实际体力恢复速度 = 基本体力恢复速度 × (1 + 攻速BUFF)"),
      el("div", {}, "招式消耗体力 = 武学前后摇 ÷ 3 × 100"),
      el("div", {}, "PVP 每帧恢复 = 实际体力恢复速度 ÷ 40；PVE 每帧恢复 = 实际体力恢复速度 ÷ 30"),
      el("div", {}, "攻击间隔(帧) = ROUNDUP(招式消耗体力 ÷ 每帧恢复, 0)"),
    ]),
  ]);
}

function metricSegmented() {
  const wrap = el("div", { class: "calc-seg", id: "metricSeg" });
  [
    ["pvp", "PVP"],
    ["pve", "PVE"],
  ].forEach(([id, label]) => {
    const btn = el(
      "button",
      {
        class: `calc-seg-btn ${state.metric === id ? "active" : ""}`,
        type: "button",
        "data-metric": id,
      },
      label,
    );
    btn.addEventListener("click", () => {
      state.metric = id;
      wrap
        .querySelectorAll(".calc-seg-btn")
        .forEach((b) =>
          b.classList.toggle("active", b.dataset.metric === id),
        );
      saveState();
      renderResults();
    });
    wrap.appendChild(btn);
  });
  return wrap;
}

function lookupBar() {
  const input = el("input", {
    id: "pvp-target-frames",
    type: "number",
    step: "1",
    min: "1",
    value: String(DEFAULTS.targetFrames),
  });
  inputs.targetFrames = input;
  input.addEventListener("input", () => {
    state.targetFrames = readTargetFrames();
    saveState();
    renderLookup();
  });
  return el("div", { class: "calc-lookup" }, [
    el("span", { id: "lookupLabel" }, "反查：目标 PVP 间隔"),
    input,
    el("span", {}, "帧 → 最低先天身法"),
    el("strong", { id: "lookupResult" }, "—"),
  ]);
}

function tableSection() {
  const showAll = el("input", { type: "checkbox", id: "pvp-show-all" });
  inputs.showAll = showAll;
  showAll.addEventListener("change", scheduleRender);

  return el("section", { class: "filter-panel" }, [
    el("div", { class: "filter-panel-header calc-static calc-table-header" }, [
      el("div", { class: "filter-panel-title" }, "攻击间隔变化表"),
      el("div", { class: "filter-panel-actions calc-toolbar" }, [
        metricSegmented(),
        el("label", { class: "calc-check", for: showAll.id }, [
          showAll,
          "显示全部",
        ]),
        el(
          "button",
          {
            class: "btn btn-ghost btn-sm",
            type: "button",
            onclick: copyTable,
          },
          "复制表格",
        ),
      ]),
    ]),
    el("div", { class: "filter-panel-content" }, [
      el(
        "p",
        { class: "calc-hint", id: "tableHint" },
        "仅显示攻击间隔发生变化的先天身法区间。",
      ),
      el("div", { class: "calc-table-wrap", id: "tableWrap" }, [
        el("table", { class: "passive-table calc-table", id: "calcTable" }),
      ]),
      el("div", { class: "calc-empty hidden", id: "tableEmpty" }, "没有可展示的数据"),
      lookupBar(),
    ]),
  ]);
}

function chartSection() {
  return el("section", { class: "filter-panel" }, [
    el("div", { class: "filter-panel-header calc-static" }, [
      el("div", { class: "filter-panel-title" }, "变化趋势"),
      el("div", { class: "filter-panel-actions" }, [
        el(
          "span",
          { class: "text-muted text-sm", id: "chartCaption" },
          "PVP 攻击间隔（帧）",
        ),
      ]),
    ]),
    el("div", { class: "filter-panel-content" }, [
      el("p", { class: "calc-scroll-hint" }, "左右滑动查看完整图表"),
      el("div", { class: "calc-chart-wrap", id: "chartWrap" }),
    ]),
  ]);
}

function buildPage() {
  const app = document.getElementById("app");
  app.appendChild(el("h1", { class: "page-title" }, "PVP 攻击间隔计算"));
  app.appendChild(
    el(
      "p",
      { class: "page-subtitle" },
      "固定其他参数，查看 PVP 攻击间隔（帧）随先天身法的变化。公式与默认值来自《攻速帧数转换计算器 v1.0》。",
    ),
  );

  app.appendChild(
    el("section", { class: "filter-panel calc-params" }, [
      el("div", { class: "filter-panel-header calc-static" }, [
        el("div", { class: "filter-panel-title" }, "参数设置"),
        el("div", { class: "filter-panel-actions" }, [
          el(
            "button",
            {
              class: "btn btn-ghost btn-sm",
              type: "button",
              onclick: resetParams,
            },
            "重置参数",
          ),
        ]),
      ]),
      el("div", { class: "filter-panel-content" }, [
        el("div", { class: "preset-sec-head" }, "固定参数"),
        el("div", { class: "calc-grid" }, [
          numberField("基本轻功等级", "basicQinggong", { step: 1, min: 0 }),
          numberField("经脉后天身法加成", "meridianDex", { step: 1 }),
          numberField("轻功攻速系数", "qinggongAtkSpd", { step: 1 }),
          numberField("武学前后摇", "windup", {
            step: 0.01,
            min: 0.01,
            unit: "秒",
          }),
          numberField("攻速BUFF", "atkSpdBuff", {
            step: 0.01,
            unit: "小数",
          }),
          numberField("体力上限", "tiliMax", { step: 1, min: 1 }),
        ]),
        el("div", { class: "preset-sec-head" }, "先天身法"),
        el("div", { class: "calc-grid" }, [
          numberField("当前先天身法", "innateDex", { step: 1, min: 0 }),
          numberField("扫描最小值", "scanMin", {
            step: 1,
            min: 0,
            max: SCAN_LIMIT,
          }),
          numberField("扫描最大值", "scanMax", {
            step: 1,
            min: 0,
            max: SCAN_LIMIT,
          }),
        ]),
        el(
          "p",
          { class: "calc-hint calc-params-note" },
          "攻速BUFF 输入小数（0.2 = 20%）；体力上限只影响 PVE 攻击段数与间隔，不影响 PVP 攻击间隔。",
        ),
        formulaDetails(),
      ]),
    ]),
  );

  app.appendChild(
    el("section", { class: "calc-summary-section" }, [
      el("div", { class: "calc-summary-head" }, [
        el("h2", { class: "calc-summary-title" }, "当前结果"),
        el("span", { class: "text-muted text-sm", id: "summaryDex" }, "先天身法 55"),
      ]),
      el("div", { class: "calc-summary", id: "summary" }),
    ]),
  );

  app.appendChild(chartSection());
  app.appendChild(tableSection());
}

function applyStateToInputs() {
  INPUT_KEYS.forEach((key) => {
    if (inputs[key]) inputs[key].value = String(state[key]);
  });
  if (inputs.showAll) inputs.showAll.checked = state.showAll;
  if (inputs.targetFrames) inputs.targetFrames.value = String(state.targetFrames);
  document
    .querySelectorAll("#metricSeg .calc-seg-btn")
    .forEach((b) =>
      b.classList.toggle("active", b.dataset.metric === state.metric),
    );
}

/* ==================== 渲染 ==================== */

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    readState();
    saveState();
    renderResults();
  }, 120);
}

function renderResults() {
  const points = [];
  for (let dex = state.scanMin; dex <= state.scanMax; dex++) {
    points.push(calcAt(dex, state));
  }
  lastSeries = points;
  const current = calcAt(state.innateDex, state);
  renderSummary(current);
  renderTable(points);
  renderChart(points, current);
  renderLookup();
}

function statCard(label, value, unit, accent = false) {
  return el("div", { class: `calc-stat ${accent ? "calc-stat-accent" : ""}` }, [
    el("div", { class: "calc-stat-label" }, label),
    el("div", { class: "calc-stat-value" }, [
      value,
      unit ? el("span", { class: "calc-stat-unit" }, unit) : null,
    ]),
  ]);
}

function renderSummary(p) {
  const summary = document.getElementById("summary");
  if (!summary) return;
  const dexLabel = document.getElementById("summaryDex");
  if (dexLabel) {
    dexLabel.textContent = `先天身法 ${fmt(state.innateDex, 2)}`;
  }
  clearChildren(summary);
  summary.appendChild(statCard("等效身法", fmt(p.effectiveDex, 2)));
  summary.appendChild(statCard("基本恢复/秒", fmt(p.baseRate, 2)));
  summary.appendChild(statCard("实际恢复/秒", fmt(p.rate, 2)));
  summary.appendChild(statCard("招式消耗体力", fmt(p.cost, 2)));
  summary.appendChild(statCard("攻击段数", fmtInt(p.segments)));
  summary.appendChild(statCard("PVE 间隔", fmtInt(p.pve), "帧"));
  summary.appendChild(statCard("PVP 间隔", fmtInt(p.pvp), "帧", true));
}

function buildRows(points, metric, ignoreShowAll = false) {
  if (state.showAll && !ignoreShowAll) {
    return points.map((p) => ({
      start: p.dex,
      end: p.dex,
      value: p[metric],
      startPoint: p,
      endPoint: p,
    }));
  }
  const rows = [];
  let prevValue;
  for (const p of points) {
    const v = p[metric];
    if (v !== prevValue) {
      if (rows.length) rows[rows.length - 1].end = p.dex - 1;
      rows.push({
        start: p.dex,
        end: p.dex,
        value: v,
        startPoint: p,
        endPoint: p,
      });
      prevValue = v;
    } else {
      const row = rows[rows.length - 1];
      row.end = p.dex;
      row.endPoint = p;
    }
  }
  return rows;
}

function renderTable(points) {
  const table = document.getElementById("calcTable");
  const hint = document.getElementById("tableHint");
  const wrap = document.getElementById("tableWrap");
  const empty = document.getElementById("tableEmpty");
  if (!table || !hint || !wrap || !empty) return;

  const metric = state.metric;
  const metricLabel = metric === "pve" ? "PVE" : "PVP";

  if (!points.length) {
    hint.textContent = "扫描范围为空，请调整最小值与最大值。";
    wrap.classList.add("hidden");
    empty.classList.remove("hidden");
    lastTable = null;
    return;
  }

  hint.textContent = state.showAll
    ? `显示 ${points.length} 个先天身法取值（${metricLabel}）。`
    : `仅显示 ${metricLabel} 攻击间隔发生变化的先天身法区间。`;

  const rows = buildRows(points, metric);
  const headers = [
    { text: "先天身法", cls: "" },
    { text: "等效身法", cls: "num calc-col-secondary" },
    { text: "实际恢复/秒", cls: "num calc-col-secondary" },
    ...(metric === "pve"
      ? [{ text: "攻击段数", cls: "num calc-col-secondary" }]
      : []),
    { text: `${metricLabel}攻击间隔(帧)`, cls: "num" },
    { text: "较上一档", cls: "num" },
  ];

  const thead = el("thead");
  const headRow = el("tr");
  headers.forEach((h) => headRow.appendChild(el("th", { class: h.cls }, h.text)));
  thead.appendChild(headRow);

  const tbody = el("tbody");
  const copyRows = [];
  let prevValue = null;

  rows.forEach((row, index) => {
    const delta =
      prevValue == null || row.value == null || prevValue == null
        ? null
        : row.value - prevValue;
    const cells = [
      {
        text: rangeText(row.start, row.end, (v) => String(v)),
        cls: "",
      },
      {
        text: rangeText(
          row.startPoint.effectiveDex,
          row.endPoint.effectiveDex,
          (v) => fmt(v, 2),
        ),
        cls: "num calc-col-secondary",
      },
      {
        text: rangeText(row.startPoint.rate, row.endPoint.rate, (v) =>
          fmt(v, 2),
        ),
        cls: "num calc-col-secondary",
      },
      ...(metric === "pve"
        ? [
            {
              text: fmtInt(row.startPoint.segments),
              cls: "num calc-col-secondary",
            },
          ]
        : []),
      {
        text: fmtInt(row.value),
        cls: "num calc-metric-cell",
      },
      {
        text:
          index === 0 || delta == null
            ? "—"
            : `${delta > 0 ? "+" : ""}${delta}`,
        cls: "num",
      },
    ];

    const tr = el("tr");
    const isCurrent =
      state.innateDex >= row.start && state.innateDex <= row.end;
    if (isCurrent) tr.classList.add("calc-current");
    cells.forEach((cell) => {
      tr.appendChild(el("td", { class: cell.cls }, cell.text));
    });
    tbody.appendChild(tr);

    copyRows.push(cells.map((c) => c.text));
    prevValue = row.value;
  });

  clearChildren(table);
  table.appendChild(thead);
  table.appendChild(tbody);
  wrap.classList.remove("hidden");
  empty.classList.add("hidden");
  lastTable = { headers: headers.map((h) => h.text), rows: copyRows };
}

/* ==================== 图表 ==================== */

function renderChart(points, current) {
  const wrap = document.getElementById("chartWrap");
  const caption = document.getElementById("chartCaption");
  if (!wrap) return;
  const metric = state.metric;
  const metricLabel = metric === "pve" ? "PVE" : "PVP";
  if (caption) caption.textContent = `${metricLabel} 攻击间隔（帧）`;

  const values = points.map((p) => p[metric]);
  if (
    !points.length ||
    values.some((v) => v == null || !Number.isFinite(v))
  ) {
    wrap.innerHTML = '<div class="calc-empty">没有可展示的数据</div>';
    return;
  }

  const W = 760;
  const pad = { l: 50, r: 18, t: 22 };
  const x0 = pad.l;
  const x1 = W - pad.r;
  const y0 = pad.t;

  const dexMin = points[0].dex;
  const dexMax = points[points.length - 1].dex;
  const vMin = Math.min(...values);
  const vMax = Math.max(...values);

  const xScale = (d) =>
    dexMax === dexMin ? x0 : x0 + ((d - dexMin) / (dexMax - dexMin)) * (x1 - x0);

  // 变化区间：连续相同间隔合并为一段
  const labelRows = buildRows(points, metric, true);
  const changeRows = labelRows.slice(1);
  const showLabels = labelRows.length <= 8;

  // X 轴刻度只标注间隔发生变化的先天身法；无变化时退回等距刻度
  const xTicks = changeRows.length
    ? changeRows.map((row) => row.start)
    : [0, 1, 2, 3, 4].map((i) =>
        Math.round(dexMin + ((dexMax - dexMin) * i) / 4),
      );
  const tickList = [...new Set(xTicks)];

  // 刻度文字按行错开，密集时自动换行避免重叠
  const charW = 6.8;
  const rowRight = [];
  const xLabels = tickList.map((d) => {
    const x = xScale(d);
    const half = (String(d).length * charW) / 2;
    let row = 0;
    while (rowRight[row] != null && x - half < rowRight[row] + 5) row++;
    rowRight[row] = x + half;
    return { d, x, row };
  });
  const labelRowCount = Math.max(1, rowRight.length);

  const padB = 26 + labelRowCount * 13;
  const H = 250 + padB;
  const y1 = H - padB;

  const ySpan = vMax === vMin ? 1 : vMax - vMin;
  const yPad = Math.max(0.5, ySpan * 0.15);
  const yLow = vMin - yPad;
  const yHigh = vMax + yPad;

  const yScale = (v) =>
    yHigh === yLow ? (y0 + y1) / 2 : y0 + ((yHigh - v) / (yHigh - yLow)) * (y1 - y0);

  const n = (v) => Number(v.toFixed(1));

  // 横向网格与 Y 轴刻度
  const yTicks = [];
  if (vMax === vMin) {
    yTicks.push(vMin);
  } else {
    const step = Math.max(1, Math.ceil((vMax - vMin) / 4));
    for (let v = vMin; v < vMax; v += step) yTicks.push(v);
    yTicks.push(vMax);
  }
  let grid = "";
  yTicks.forEach((v) => {
    const y = n(yScale(v));
    grid += `<line class="chart-grid" x1="${x0}" y1="${y}" x2="${x1}" y2="${y}"/>`;
    grid += `<text class="chart-label" x="${x0 - 8}" y="${y + 4}" text-anchor="end">${Math.round(v)}</text>`;
  });

  // X 轴：变化点刻度线 + 错行刻度文字
  const tickCls = changeRows.length
    ? "chart-label chart-change"
    : "chart-label";
  const showXGrid = tickList.length <= 40;
  let xGrid = "";
  xLabels.forEach(({ d, x, row }) => {
    const tx = n(x);
    if (showXGrid) {
      xGrid += `<line class="chart-grid" x1="${tx}" y1="${y0}" x2="${tx}" y2="${y1}"/>`;
    }
    xGrid += `<text class="${tickCls}" x="${tx}" y="${y1 + 16 + row * 13}" text-anchor="middle">${d}</text>`;
  });

  // 阶梯线
  let linePath = `M ${n(xScale(points[0].dex))} ${n(yScale(values[0]))}`;
  for (let i = 1; i < points.length; i++) {
    linePath += ` H ${n(xScale(points[i].dex))} V ${n(yScale(values[i]))}`;
  }
  let areaPath;
  if (points.length === 1) {
    linePath = `M ${x0} ${n(yScale(values[0]))} H ${x1}`;
    areaPath = `M ${x0} ${n(yScale(values[0]))} H ${x1} L ${x1} ${y1} L ${x0} ${y1} Z`;
  } else {
    areaPath = `${linePath} L ${n(xScale(dexMax))} ${y1} L ${n(xScale(dexMin))} ${y1} Z`;
  }

  // 变化点圆点与数值标注
  let dots = "";
  let labels = "";
  labelRows.forEach((row) => {
    const x = n(xScale(row.start));
    const y = n(yScale(row.value));
    dots += `<circle class="chart-dot" cx="${x}" cy="${y}" r="3.5"/>`;
    if (showLabels) {
      const anchor = x > x1 - 40 ? "end" : "start";
      const dx = anchor === "end" ? -6 : 6;
      labels += `<text class="chart-value" x="${n(x + dx)}" y="${n(y - 8)}" text-anchor="${anchor}">${fmtInt(row.value)}</text>`;
    }
  });

  // 当前先天身法标记
  let currentLine = "";
  if (current.dex >= dexMin && current.dex <= dexMax) {
    const cx = n(xScale(current.dex));
    const nearRight = cx > x1 - 40;
    currentLine = `<line class="chart-current" x1="${cx}" y1="${y0}" x2="${cx}" y2="${y1}"/>`;
    currentLine += `<text class="chart-current-label" x="${n(cx + (nearRight ? -5 : 5))}" y="${y0 + 12}" text-anchor="${nearRight ? "end" : "start"}">当前 ${current.dex}</text>`;
  }

  wrap.innerHTML = `<svg class="calc-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${metricLabel}攻击间隔随先天身法变化">
    ${grid}
    ${xGrid}
    <path class="chart-area" d="${areaPath}"/>
    ${currentLine}
    <path class="chart-line" d="${linePath}"/>
    ${dots}
    ${labels}
    <line class="chart-axis" x1="${x0}" y1="${y1}" x2="${x1}" y2="${y1}"/>
    <line class="chart-axis" x1="${x0}" y1="${y0}" x2="${x0}" y2="${y1}"/>
    <text class="chart-label" x="${(x0 + x1) / 2}" y="${H - 8}" text-anchor="middle">先天身法</text>
  </svg>`;
}

/* ==================== 反查 ==================== */

function renderLookup() {
  const label = document.getElementById("lookupLabel");
  const result = document.getElementById("lookupResult");
  if (!label || !result) return;
  const metric = state.metric;
  const metricLabel = metric === "pve" ? "PVE" : "PVP";
  label.textContent = `反查：目标 ${metricLabel} 间隔`;

  const target = readTargetFrames();
  if (!lastSeries.length || !Number.isFinite(target)) {
    result.textContent = "—";
    return;
  }

  const hit = lastSeries.find(
    (p) => p[metric] != null && p[metric] <= target,
  );
  if (!hit) {
    const minValue = Math.min(
      ...lastSeries.map((p) => p[metric]).filter((v) => v != null),
    );
    result.textContent = Number.isFinite(minValue)
      ? `范围内无法达到 ${target} 帧（最低 ${minValue} 帧）`
      : "范围内无法达到";
    return;
  }
  result.textContent = `≥ ${hit.dex}（${hit[metric]} 帧）`;
}

/* ==================== 操作 ==================== */

function copyTable() {
  if (!lastTable || !lastTable.rows.length) {
    toast("没有可复制的内容", "info", 1500);
    return;
  }
  const text = [lastTable.headers.join("\t"), ...lastTable.rows.map((r) => r.join("\t"))].join("\n");
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => toast("表格已复制", "success", 1500))
      .catch(() => fallbackCopy(text));
    return;
  }
  fallbackCopy(text);
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  toast(ok ? "表格已复制" : "复制失败，请手动选择表格", ok ? "success" : "error", 1600);
}

function resetParams() {
  state = { ...DEFAULTS };
  applyStateToInputs();
  saveState();
  renderResults();
  toast("已恢复默认参数", "success", 1500);
}

/* ==================== 初始化 ==================== */

function init() {
  initHeader("pvp").catch(() => {});
  loadState();
  buildPage();
  applyStateToInputs();
  readState();
  renderResults();
}

document.addEventListener("DOMContentLoaded", init);
