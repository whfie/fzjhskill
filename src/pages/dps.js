// 秒伤计算页
// 依据腾讯文档「计算(隐脉版)」公式；武学系数取 skill.json / skillAuto.json；
// 神兵参数取 weaponSpecials.json 的特性公式结合人物参数动态计算。
import "../styles/main.css";
import { initHeader } from "../components/Header.js";
import { el, clearChildren } from "../utils/dom.js";
import { formatChineseNumber } from "../utils/format.js";
import { toast } from "../components/Toast.js";
import { Modal } from "../components/Modal.js";
import { loadResource, loadVersion } from "../core/dataLoader.js";
import { createTemplateBar } from "../components/DpsTemplateBar.js";
import { showDpsCompareModal } from "../components/DpsCompareModal.js";
import { showDpsRowDetailModal } from "../components/DpsRowDetailModal.js";
import { showDerivedFormulaModal } from "../components/DpsDerivedFormulaModal.js";
import { createQJSlotSelect } from "../components/DpsQuanJiaoSlotSelect.js";
import { buildAllRows, deriveContext, calcCompare } from "../core/dpsCalc.js";
import {
  buildQuanJiaoCatalog,
  buildQuanJiaoSpecMap,
  getQuanJiaoDefValues,
  getQuanJiaoDefBonus,
} from "../core/quanjiaoSpec.js";
import {
  ATK_FIELDS,
  DEF_FIELDS,
  GLOBAL_FIELDS,
  ATK_DEFAULTS,
  DEF_DEFAULTS,
  GLOBAL_DEFAULTS,
  RESULT_COLUMNS,
  RESULT_TABLE_COLUMN_KEYS,
  WEAPON_VIEW_MODES,
  STORAGE_KEYS,
  FORGOTTEN_DEF_OVERRIDE,
  QUANJIAO_BRANCHES,
  QUANJIAO_DEF_BONUS_MODES,
  getOffhandOptions,
  defaultQuanJiaoConfig,
  WEIGHT,
  NO_WEIGHT_SPEED,
  weightSpeedRate,
} from "../data/dpsConstants.js";
import { METHOD_NAMES } from "../data/mappings.js";

// 主表格 / 复制内容的列顺序（对比弹窗仍使用 RESULT_COLUMNS 原始顺序）
const TABLE_COLUMNS = RESULT_TABLE_COLUMN_KEYS
  .map((key) => RESULT_COLUMNS.find((col) => col.key === key))
  .filter(Boolean);

/* ==================== 状态 ==================== */

const OPTIONS_DEFAULT = Object.freeze({
  showNpc: false,
  balanceNeili: false,
  weaponView: "best",
  // 互备拳脚使用绑定副手：默认关；打开后有 combob 的拳脚行优先用绑定互备拳脚
  useComboOffhand: false,
  search: "",
  sortKey: "dps",
  sortDir: "desc",
  // 参照武学行 key；空串表示不启用相对秒伤
  refRowKey: "",
});

// 被遗忘开关：开启后防御系数/招架等级在界面上固定为 50 / 0，state.def 仍保存遗忘前的原值。
const FORGOTTEN_KEYS = Object.keys(FORGOTTEN_DEF_OVERRIDE);

let state = {
  atk: { ...ATK_DEFAULTS },
  def: { ...DEF_DEFAULTS },
  globals: { ...GLOBAL_DEFAULTS },
  defForgotten: false,
  ...OPTIONS_DEFAULT,
};

let skillData = null;
let skillAutoData = null;
let weaponSpecialsData = null;
let activeZhaoData = null;
let characterData = null;
let characterPoolData = null;
let quanjiaoCatalog = null;
let allRows = [];
let viewRows = [];
let lastCtx = null;
let selectedKeys = [];

const inputRefs = { atk: {}, def: {}, globals: {} };
let renderTimer = null;
let forgottenInput = null;
let savedParry = null; // 被遗忘前的防御系数/招架等级
let offhandCombo = null; // 可搜索副手下拉框（{ setOptions, setValue }）
let refCombo = null; // 参照武学下拉框（{ setOptions, setValue }）
let comboOffhandInput = null; // 「互备拳脚使用绑定副手」开关
let balanceNeiliInput = null; // 「平衡耗内速度」开关
let selectedMethods = new Set(); // 武学类型多选筛选（不持久化）
let methodFilterUI = null; // 武学类型下拉按钮 / 菜单
const qjRefs = {}; // 五个分支的槽位特性 / 等级 / 谙技值控件
const weightRefs = {}; // 神兵重量输入 / 档位展示
let qjDefBonusSelect = null; // 防守方「拳脚特性防御加成」下拉框
const qjDefBonusOptions = {}; // value → option，标签里的生效数值随参数动态刷新

/* ==================== 本地存储 ==================== */

// 锥形硬度 / 韧性已从界面移除，计算引擎固定用默认值；旧存档里残留的自定义值直接丢弃。
// 拳脚特性配置按分支逐项合并默认值，兼容旧存档缺字段的情况。
function normalizeGlobals(saved) {
  const g = { ...GLOBAL_DEFAULTS, ...(saved || {}) };
  delete g.hardness;
  delete g.toughness;
  const defaults = defaultQuanJiaoConfig();
  const qj = {};
  for (const b of QUANJIAO_BRANCHES) {
    qj[b.key] = { ...defaults[b.key], ...(saved?.quanjiao?.[b.key] || {}) };
  }
  g.quanjiao = qj;
  // 重量覆盖只保留有效数字；未覆盖项回落到 WEIGHT 预设
  const weights = {};
  for (const [name, v] of Object.entries(saved?.weights || {})) {
    if (Object.prototype.hasOwnProperty.call(WEIGHT, name) && Number.isFinite(Number(v)) && Number(v) > 0) {
      weights[name] = Number(v);
    }
  }
  g.weights = weights;
  if (!QUANJIAO_DEF_BONUS_MODES.some((m) => m.value === g.qjDefBonus)) g.qjDefBonus = "";
  return g;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.options);
    if (!raw) return;
    const saved = JSON.parse(raw) || {};
    state = {
      ...state,
      atk: { ...ATK_DEFAULTS, ...(saved.atk || {}) },
      def: { ...DEF_DEFAULTS, ...(saved.def || {}) },
      globals: normalizeGlobals(saved.globals),
      defForgotten: !!saved.defForgotten,
      options: undefined,
    };
    delete state.options;
    for (const k of Object.keys(OPTIONS_DEFAULT)) {
      if (saved[k] !== undefined) state[k] = saved[k];
    }
    // 兼容旧存档里的 onlyBest 布尔值；非法档位回落到默认的最优神兵。
    if (saved.weaponView === undefined && saved.onlyBest !== undefined) {
      state.weaponView = saved.onlyBest ? "best" : "all";
    }
    if (!WEAPON_VIEW_MODES.some((m) => m.value === state.weaponView)) {
      state.weaponView = "best";
    }
    state.search = ""; // 搜索条件不持久化
    state.refRowKey = saved.refRowKey || "";
  } catch {
    /* 忽略损坏数据 */
  }
}

function saveState() {
  try {
    // globals 里含 offhand（不随人物模板变化），随其它全局常量一起持久化
    const { showNpc, balanceNeili, weaponView, useComboOffhand, sortKey, sortDir, refRowKey } = state;
    localStorage.setItem(
      STORAGE_KEYS.options,
      JSON.stringify({ atk: state.atk, def: state.def, globals: state.globals, defForgotten: state.defForgotten, showNpc, balanceNeili, weaponView, useComboOffhand, sortKey, sortDir, refRowKey }),
    );
  } catch {
    /* 存储不可用时忽略 */
  }
}

/* ==================== 工具 ==================== */

// 表格有几千个数字单元格，Intl.NumberFormat/toLocaleString 在这里是主要瓶颈；
// 用 toFixed + 正则分组代替，输出与原来的「最少 0 位小数、最多 digits 位」一致。
function formatNumber(value, digits = 1) {
  let s = Number(value).toFixed(digits);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function fmt(value, col, row) {
  // 返回纯文本，由调用方用 textContent 写入，避免 innerHTML 转义与解析开销
  if (col.key === "weapon" && row?.weaponDisplay) return row.weaponDisplay;
  if (value == null || value === "") return "—";
  if (col.type === "text") return String(value);
  if (!Number.isFinite(value)) return "—";
  // 耗内速度：括号里显示该行当前加力值（平衡后会是虚拟加力值）
  if (col.key === "neiliSpeed" && Number.isFinite(row?.powerValue)) {
    return `${formatNumber(value, col.digits ?? 0)}（${Math.round(row.powerValue)}）`;
  }
  switch (col.type) {
    case "framesRtt": {
      // 单次帧数：显示总帧数 + RTT 增量，如 10（+2）；网络延迟为 0 时只显示 8。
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
      return formatNumber(value, col.digits ?? 1);
    default:
      return String(value);
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readNumber(group, key) {
  const input = inputRefs[group][key];
  if (!input) return state[group][key];
  const raw = String(input.value ?? "").trim();
  if (raw === "") return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : state[group][key];
}

function readInputs() {
  for (const [group, fields] of [
    ["atk", ATK_FIELDS],
    ["def", DEF_FIELDS],
    ["globals", GLOBAL_FIELDS],
  ]) {
    for (const f of fields) {
      // 被遗忘时这两个输入框显示的是 50 / 0，不能覆盖 state.def 里保存的原始值。
      if (group === "def" && state.defForgotten && FORGOTTEN_KEYS.includes(f.key)) continue;
      state[group][f.key] = readNumber(group, f.key);
    }
  }
  readQuanJiaoInputs();
}

// 拳脚特性控件不在 GLOBAL_FIELDS（数字输入）里，单独读回 state
function readQuanJiaoInputs() {
  const config = state.globals.quanjiao;
  if (!config) return;
  for (const b of QUANJIAO_BRANCHES) {
    const refs = qjRefs[b.key];
    if (!refs || !config[b.key]) continue;
    const cfg = config[b.key];
    for (const slot of [1, 2, 3]) {
      cfg[`s${slot}`] = refs[`s${slot}`].value;
      cfg[`l${slot}`] = Number(refs[`l${slot}`].value) || 1;
    }
    const n = Number(refs.jq.value);
    cfg.jq = Number.isFinite(n) ? n : 0;
  }
  if (qjDefBonusSelect) state.globals.qjDefBonus = qjDefBonusSelect.value;
}

function syncQuanJiaoInputs() {
  const config = state.globals.quanjiao;
  if (!config) return;
  for (const b of QUANJIAO_BRANCHES) {
    const refs = qjRefs[b.key];
    const cfg = config[b.key];
    if (!refs || !cfg) continue;
    for (const slot of [1, 2, 3]) {
      refs[`s${slot}`].value = cfg[`s${slot}`];
      refs[`l${slot}`].value = String(cfg[`l${slot}`]);
    }
    refs.jq.value = String(cfg.jq);
  }
  if (qjDefBonusSelect) qjDefBonusSelect.value = state.globals.qjDefBonus;
}

function applyParamsToInputs(group) {
  for (const [key, input] of Object.entries(inputRefs[group])) {
    if (!input) continue;
    if (group === "def" && state.defForgotten && FORGOTTEN_KEYS.includes(key)) continue;
    input.value = String(state[group][key] ?? "");
  }
}

/**
 * 防守方被遗忘开关：与「平均气血攻击」预设弹窗逻辑一致。
 * 开启时把防御系数 / 招架等级置为 50 / 0 并禁用输入，关闭时还原遗忘前的数值；
 * 只有这两个字段受影响，且仅用于面板防御力公式。
 */
function applyForgottenUI() {
  if (!forgottenInput) return;
  forgottenInput.checked = state.defForgotten;
  if (state.defForgotten) {
    if (!savedParry) {
      savedParry = {
        defFactor: Number(state.def.defFactor),
        parryLevel: Number(state.def.parryLevel),
      };
    }
    for (const key of FORGOTTEN_KEYS) {
      const input = inputRefs.def[key];
      if (!input) continue;
      input.value = String(FORGOTTEN_DEF_OVERRIDE[key]);
      input.disabled = true;
      input.closest(".calc-field")?.classList.add("is-forgotten");
    }
  } else {
    if (savedParry) {
      state.def.defFactor = savedParry.defFactor;
      state.def.parryLevel = savedParry.parryLevel;
      savedParry = null;
    }
    for (const key of FORGOTTEN_KEYS) {
      const input = inputRefs.def[key];
      if (!input) continue;
      input.disabled = false;
      input.closest(".calc-field")?.classList.remove("is-forgotten");
    }
    applyParamsToInputs("def");
  }
}

function forgottenSection() {
  forgottenInput = el("input", { type: "checkbox", id: "dps-def-forgotten" });
  forgottenInput.checked = state.defForgotten;
  forgottenInput.addEventListener("change", () => {
    // 切换前先把界面上的当前值读回 state，避免手动输入尚未触发防抖渲染时丢失。
    readInputs();
    state.defForgotten = !!forgottenInput.checked;
    applyForgottenUI();
    saveState();
    renderAll();
  });
  return el("div", { class: "preset-forgotten-toggle dps-forgotten-toggle" }, [
    el("span", {}, "防守方被遗忘"),
    el("label", { class: "toggle-switch", for: forgottenInput.id }, [
      forgottenInput,
      el("span", { class: "toggle-slider" }),
    ]),
  ]);
}

/* ==================== 页面构建 ==================== */

function numberField(labelText, group, key, step, unit) {
  const input = el("input", {
    type: "number",
    id: `dps-${group}-${key}`,
    value: String(state[group][key]),
    step: String(step ?? 1),
    inputmode: "decimal",
  });
  input.addEventListener("input", scheduleRender);
  input.addEventListener("change", scheduleRender);
  inputRefs[group][key] = input;
  const inner = [input];
  if (unit) inner.push(el("span", { class: "field-unit" }, unit));
  return el("div", { class: "calc-field" }, [
    el("label", { for: input.id }, labelText),
    el("div", { class: "input-with-unit" }, inner),
  ]);
}

function fieldGrid(fields, group, extra = []) {
  return el(
    "div",
    { class: "calc-grid preset-grid" },
    [...fields.map((f) => numberField(f.label, group, f.key, f.step, f.unit)), ...extra],
  );
}

/* ==================== 神兵重量：可编辑 + 还原 ==================== */

function syncWeightInputs() {
  for (const name of Object.keys(WEIGHT)) {
    const ref = weightRefs[name];
    if (!ref) continue;
    ref.input.value = String(state.globals.weights[name] ?? WEIGHT[name]);
  }
}

function refreshWeightTiers(ctx) {
  const a = ctx.effectiveArmStrength;
  for (const name of Object.keys(WEIGHT)) {
    const ref = weightRefs[name];
    if (!ref) continue;
    if (NO_WEIGHT_SPEED.includes(name)) {
      ref.tier.textContent = "不加速";
      continue;
    }
    const { rate } = weightSpeedRate(a, state.globals.weights[name] ?? WEIGHT[name]);
    ref.tier.textContent = `${rate >= 0 ? "+" : ""}${Math.round(rate * 100)}%`;
  }
}

function showWeightModal() {
  const modal = new Modal({ title: `神兵重量（${Object.keys(WEIGHT).length}）`, size: "md" });
  const search = el("input", {
    class: "search-input",
    type: "search",
    placeholder: "搜索神兵",
  });
  const body = el("tbody");
  const rowRefs = [];

  for (const name of Object.keys(WEIGHT)) {
    const input = el("input", {
      class: "dps-weight-input",
      type: "number",
      min: "1",
      step: "1",
      value: String(state.globals.weights[name] ?? WEIGHT[name]),
    });
    input.addEventListener("change", () => {
      const v = Number(input.value);
      if (!Number.isFinite(v) || v <= 0) {
        input.value = String(state.globals.weights[name] ?? WEIGHT[name]);
        return;
      }
      state.globals.weights[name] = v;
      saveState();
      renderAll();
    });
    const tier = el("td", { class: "dps-weight-tier" }, "—");
    weightRefs[name] = { input, tier };
    const tr = el("tr", {}, [el("td", {}, name), el("td", {}, input), tier]);
    rowRefs.push({ name, tr });
    body.appendChild(tr);
  }
  search.addEventListener("input", () => {
    const q = search.value.trim();
    for (const { name, tr } of rowRefs) tr.hidden = !!q && !name.includes(q);
  });

  if (lastCtx) refreshWeightTiers(lastCtx);
  modal.setBody([
    el("div", { class: "search-bar dps-weight-modal-search" }, [
      el("span", { class: "search-icon", html: "&#128269;" }),
      search,
    ]),
    el("div", { class: "dps-weight-table-wrap" }, el("table", { class: "dps-weight-table" }, [
      el("thead", {}, el("tr", {}, [
        el("th", {}, "神兵"), el("th", {}, "重量"), el("th", {}, "当前档位"),
      ])),
      body,
    ])),
  ]);
  modal.setFooter([
    {
      text: "还原重量",
      variant: "btn-ghost",
      onClick: () => {
        state.globals.weights = {};
        syncWeightInputs();
        saveState();
        if (lastCtx) refreshWeightTiers(lastCtx);
        renderAll();
      },
    },
    { text: "完成", variant: "btn-primary", onClick: () => modal.close() },
  ]);
  modal.show();
}

function weightSection() {
  return el("button", {
    class: "btn btn-ghost btn-sm",
    type: "button",
    onclick: showWeightModal,
  }, "设置神兵重量");
}

/* ==================== 拳脚特性：五个分支配置 ==================== */

function makeQjSelect(options, value, extraClass = "") {
  const sel = el("select", { class: `dps-qj-select ${extraClass}` });
  for (const o of options) sel.appendChild(el("option", { value: o.value }, o.label));
  sel.value = value;
  sel.addEventListener("change", scheduleRender);
  return sel;
}

// 数据异步加载完成后按「分支 + 槽位」刷新候选；只保留谙 / 浅谙特性。
// 候选项带上 character.json 的 text 描述，槽位下拉框悬停时展示。
function refreshQuanJiaoOptions() {
  if (!quanjiaoCatalog) return;
  for (const b of QUANJIAO_BRANCHES) {
    const refs = qjRefs[b.key];
    if (!refs) continue;
    for (const slot of [1, 2, 3]) {
      refs[`s${slot}`].setOptions(quanjiaoCatalog.byBranchSlot[`${b.key}-${slot}`] || []);
    }
  }
}

function quanJiaoSection() {
  const config = state.globals.quanjiao;
  const levels = Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
  const body = el("tbody", {});
  for (const b of QUANJIAO_BRANCHES) {
    const cfg = config[b.key];
    const refs = {};
    for (const slot of [1, 2, 3]) {
      refs[`s${slot}`] = createQJSlotSelect({
        branchLabel: b.label,
        slot,
        value: cfg[`s${slot}`],
        onChange: scheduleRender,
      });
      refs[`l${slot}`] = makeQjSelect(levels, String(cfg[`l${slot}`]), "dps-qj-level");
    }
    refs.jq = el("input", {
      type: "number", step: "1", class: "dps-qj-jq", value: String(cfg.jq),
      "aria-label": `${b.label}分支谙技值`,
    });
    refs.jq.addEventListener("input", scheduleRender);
    refs.jq.addEventListener("change", scheduleRender);
    qjRefs[b.key] = refs;
    body.appendChild(el("tr", {}, [
      el("th", { class: "dps-qj-branch" }, b.label),
      ...[1, 2, 3].flatMap((slot) => [
        el("td", {}, refs[`s${slot}`].node),
        el("td", { class: "dps-qj-level-cell" }, refs[`l${slot}`]),
      ]),
      el("td", { class: "dps-qj-jq-cell" }, refs.jq),
    ]));
  }
  const table = el("table", { class: "dps-qj-table" }, [
    el("thead", {}, el("tr", {}, [
      el("th", {}, "分支"),
      el("th", {}, "一槽特性"), el("th", {}, "等级"),
      el("th", {}, "二槽特性"), el("th", {}, "等级"),
      el("th", {}, "三槽特性"), el("th", {}, "等级"),
      el("th", {}, "谙技值"),
    ])),
    body,
  ]);
  const resetBtn = el("button", {
    class: "btn btn-ghost btn-sm",
    type: "button",
    onclick: () => {
      state.globals.quanjiao = defaultQuanJiaoConfig();
      syncQuanJiaoInputs();
      saveState();
      scheduleRender();
    },
  }, "还原特性");
  return el("div", { class: "dps-qj-section" }, [
    el("div", { class: "preset-sec-head" }, [
      el("span", {}, "拳脚特性（五个分支，仅谙 / 浅谙）"),
      resetBtn,
    ]),
    el("div", { class: "dps-qj-table-wrap" }, table),
  ]);
}

// 防守方参数区：把掌 / 掌+腿 分支的 DEF 特性值加到面板防御力。
// 下拉选项里括号中的数值 = 当前配置下实际生效的加成，随特性 / 等级 / 谙技值联动刷新。
function formatQjDefValue(v) {
  // 下拉项宽度有限，数字不加千分位，避免括号里的数值被截断
  return String(Math.round(Number(v) || 0));
}

function refreshQjDefBonusLabels(defValues) {
  if (!qjDefBonusSelect || !quanjiaoCatalog) return;
  for (const m of QUANJIAO_DEF_BONUS_MODES) {
    const opt = qjDefBonusOptions[m.value];
    if (!opt) continue;
    opt.textContent = m.value
      ? `${m.label}（${formatQjDefValue(getQuanJiaoDefBonus(m.value, defValues))}）`
      : m.label;
  }
  const selected = QUANJIAO_DEF_BONUS_MODES.find((m) => m.value === state.globals.qjDefBonus);
  qjDefBonusSelect.title = selected && selected.value
    ? `当前生效加成 ${formatQjDefValue(getQuanJiaoDefBonus(selected.value, defValues))}，直接加到面板防御力`
    : "不把拳脚 DEF 特性计入面板防御力";
}

function defBonusField() {
  qjDefBonusSelect = el("select", {
    class: "dps-qj-select dps-qj-def-select", id: "dps-qj-def-bonus",
  });
  for (const m of QUANJIAO_DEF_BONUS_MODES) {
    const opt = el("option", { value: m.value }, m.label);
    qjDefBonusOptions[m.value] = opt;
    qjDefBonusSelect.appendChild(opt);
  }
  qjDefBonusSelect.value = state.globals.qjDefBonus;
  qjDefBonusSelect.addEventListener("change", scheduleRender);
  return el("div", { class: "calc-field dps-qj-def-field" }, [
    el("label", { for: qjDefBonusSelect.id }, "拳脚特性防御加成"),
    qjDefBonusSelect,
  ]);
}

/* ==================== 可搜索下拉框（副手拳脚 / 参照武学共用） ==================== */

/**
 * 原生 select 无法搜索，这里做一个轻量的 combobox：
 * 输入框过滤「标签 / value」，方向键 + 回车选择，Esc / 失焦还原为当前选中项。
 * 列表按视口定位，避免被参数面板的 overflow 裁掉。
 */
function createSearchCombo({ id, label, placeholder, emptyText, fieldClass = "", getValue, onChoose }) {
  const input = el("input", {
    type: "text",
    id: `${id}-input`,
    class: "dps-combo-input",
    placeholder,
    autocomplete: "off",
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": "false",
    "aria-controls": `${id}-list`,
  });
  const list = el("div", { class: "dps-combo-list hidden", id: `${id}-list`, role: "listbox" });
  const caret = el("span", { class: "dps-combo-caret", "aria-hidden": "true" }, "▾");
  const field = el("div", { class: `calc-field dps-combo-field ${fieldClass}`.trim() }, [
    el("label", { for: input.id }, label),
    el("div", { class: "dps-combo" }, [input, caret, list]),
  ]);

  let options = [];
  let filtered = [];
  let activeIndex = -1;
  let scrollGuardUntil = 0;

  const labelOf = (v) => options.find((o) => o.value === v)?.label || "";
  const syncText = () => {
    input.value = labelOf(getValue());
    input.title = input.value; // 列宽变窄时悬停可看完整名称
  };
  const close = () => {
    list.classList.add("hidden");
    input.setAttribute("aria-expanded", "false");
    activeIndex = -1;
  };
  const highlight = () => {
    const nodes = [...list.querySelectorAll(".dps-combo-option")];
    nodes.forEach((node, i) => node.classList.toggle("is-active", i === activeIndex));
    const active = nodes[activeIndex];
    if (!active) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight;
    }
  };
  const place = () => {
    const r = input.getBoundingClientRect();
    list.style.position = "fixed";
    list.style.left = `${r.left}px`;
    list.style.top = `${r.bottom + 4}px`;
    list.style.width = `${r.width}px`;
  };
  const choose = (v) => {
    onChoose(v);
    syncText();
    close();
    input.blur();
  };
  const open = (keyword = "") => {
    const q = keyword.trim().toLowerCase();
    filtered = q
      ? options.filter((o) => `${o.label} ${o.value}`.toLowerCase().includes(q))
      : options.slice();
    activeIndex = filtered.findIndex((o) => o.value === getValue());
    clearChildren(list);
    if (!filtered.length) {
      list.appendChild(el("div", { class: "dps-combo-empty" }, emptyText));
    } else {
      filtered.forEach((o, i) => {
        const selected = o.value === getValue();
        const opt = el("div", {
          class: `dps-combo-option${selected ? " is-selected" : ""}${i === activeIndex ? " is-active" : ""}`,
          role: "option",
          "aria-selected": selected ? "true" : "false",
          "data-value": o.value,
          title: o.label,
        }, o.label);
        opt.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          choose(o.value);
        });
        list.appendChild(opt);
      });
    }
    place();
    scrollGuardUntil = Date.now() + 400;
    requestAnimationFrame(() => {
      if (!list.classList.contains("hidden")) place();
    });
    list.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
  };

  // 移动端触摸：允许输入框正常获得焦点以唤起键盘输入；
  // 软键盘弹出会触发页面滚动/视口 resize，这里改为重新定位列表而不是关闭。
  const isTouchPointer = (e) => e.pointerType === "touch" || e.pointerType === "pen";
  let touchFocused = false;
  let touchPointerAt = 0;
  const reposition = () => {
    if (!list.classList.contains("hidden")) place();
  };
  input.addEventListener("pointerdown", (e) => {
    if (!isTouchPointer(e)) return;
    touchPointerAt = Date.now();
    touchFocused = true;
    scrollGuardUntil = Date.now() + 800;
    if (list.classList.contains("hidden")) open("");
  });
  input.addEventListener("focus", () => {
    if (Date.now() - touchPointerAt < 600) {
      touchFocused = true;
      scrollGuardUntil = Date.now() + 800;
    }
    if (list.classList.contains("hidden")) open("");
    else place();
  });
  input.addEventListener("input", () => open(input.value));
  input.addEventListener("blur", () => {
    touchFocused = false;
    syncText();
    close();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.classList.contains("hidden")) { open(""); return; }
      if (!filtered.length) return;
      if (activeIndex < 0) activeIndex = e.key === "ArrowDown" ? 0 : filtered.length - 1;
      else activeIndex = e.key === "ArrowDown"
        ? (activeIndex + 1) % filtered.length
        : (activeIndex - 1 + filtered.length) % filtered.length;
      highlight();
    } else if (e.key === "Enter") {
      const pick = filtered[activeIndex >= 0 ? activeIndex : 0];
      if (!list.classList.contains("hidden") && pick) {
        e.preventDefault();
        choose(pick.value);
      }
    } else if (e.key === "Escape") {
      syncText();
      close();
      input.blur();
    }
  });
  caret.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (list.classList.contains("hidden")) {
      if (isTouchPointer(e)) {
        touchPointerAt = Date.now();
        touchFocused = true;
        scrollGuardUntil = Date.now() + 800;
      }
      open("");
      input.focus({ preventScroll: true });
    } else {
      if (isTouchPointer(e)) touchFocused = false;
      close();
    }
  });
  // 触摸输入时输入框保持聚焦，点空白区域时收起列表（blur 会同步触发）
  document.addEventListener("pointerdown", (e) => {
    if (list.classList.contains("hidden") || field.contains(e.target)) return;
    touchFocused = false;
    close();
  }, true);
  window.addEventListener("resize", reposition);
  window.visualViewport?.addEventListener("resize", reposition);
  window.visualViewport?.addEventListener("scroll", reposition);
  document.addEventListener("scroll", (e) => {
    if (e.target === list || list.contains(e.target)) return;
    if (list.classList.contains("hidden")) return;
    // 移动端输入时软键盘的弹出/页面自动滚动：只重新定位，不要把列表关掉
    if (touchFocused || Date.now() < scrollGuardUntil) {
      place();
      return;
    }
    close();
  }, true);

  return {
    element: field,
    setOptions(next) { options = next; syncText(); close(); },
    setValue() { syncText(); },
  };
}

function offhandField() {
  offhandCombo = createSearchCombo({
    id: "dps-offhand",
    label: "副手拳脚",
    placeholder: "搜索副手拳脚名称 / 门派",
    emptyText: "没有匹配的拳脚武学",
    fieldClass: "dps-offhand-field",
    getValue: () => state.globals.offhand,
    onChoose: (v) => {
      state.globals.offhand = v;
      saveState();
      renderAll();
    },
  });
  return offhandCombo.element;
}

// 参照武学：选项为当前表格的具体行（武学名 · 神兵/分支），含「无参照武学」
function referenceField() {
  refCombo = createSearchCombo({
    id: "dps-ref",
    label: "参照武学",
    placeholder: "搜索武学名 / 神兵",
    emptyText: "没有匹配的武学",
    fieldClass: "dps-ref-field",
    getValue: () => state.refRowKey,
    onChoose: (v) => {
      state.refRowKey = v;
      saveState();
      renderAll();
    },
  });
  return refCombo.element;
}

// 选项随表格行变化（神兵显示档位 / 过滤 / 参数改动）刷新；已选行不再存在时回落到无参照
function refreshRefOptions() {
  if (!refCombo) return;
  const keys = new Set(allRows.map((r) => r.key));
  if (state.refRowKey && !keys.has(state.refRowKey)) state.refRowKey = "";
  // 候选项按原始秒伤从高到低排列，首位固定为「无参照武学」
  refCombo.setOptions([
    { value: "", label: "无参照武学" },
    ...[...allRows]
      .sort((a, b) => (Number(b.dps) || 0) - (Number(a.dps) || 0))
      .map((r) => ({
        value: r.key,
        label: `${r.name} · ${r.weaponDisplay || r.weapon || "拳脚"}`,
      })),
  ]);
}

// 选项随「显示NPC武学」开关联动；当前选中值不在可见范围时仍保底保留
function refreshOffhandOptions() {
  if (!offhandCombo || !skillData) return;
  offhandCombo.setOptions(
    getOffhandOptions(skillData, skillAutoData, state.showNpc, state.globals.offhand),
  );
}

function paramsSection() {
  const atkBar = createTemplateBar({
    side: "atk",
    defaults: ATK_DEFAULTS,
    getParams: () => ({ ...state.atk }),
    onApply: (params) => {
      state.atk = { ...ATK_DEFAULTS, ...params };
      applyParamsToInputs("atk");
      saveState();
      renderAll();
    },
  });
  const defBar = createTemplateBar({
    side: "def",
    defaults: DEF_DEFAULTS,
    // 与平均气血攻击弹窗一致：被遗忘状态也随防守方人物模板一起保存。
    getParams: () => ({ ...state.def, isForgotten: state.defForgotten }),
    onApply: (params) => {
      const { isForgotten, ...rest } = params;
      state.def = { ...DEF_DEFAULTS, ...rest };
      state.defForgotten = !!isForgotten;
      savedParry = null;
      applyParamsToInputs("def");
      applyForgottenUI();
      saveState();
      renderAll();
    },
  });

  const panel = el("section", { class: "filter-panel calc-params" }, [
    el("div", {
      class: "filter-panel-header",
      onclick: () => panel.classList.toggle("collapsed"),
    }, [
      el("div", { class: "filter-panel-title" }, "人物参数与全局常量"),
      el("div", { class: "filter-panel-actions" }, [
        el("button", {
          class: "btn btn-ghost btn-sm",
          type: "button",
          onclick: (e) => {
            e.stopPropagation();
            resetParams();
          },
        }, "恢复默认参数"),
        el("span", { class: "filter-collapse-icon" }, "▾"),
      ]),
    ]),
    el("div", { class: "filter-panel-content" }, [
      el("div", { class: "preset-sec-head" }, "攻击方人物参数"),
      atkBar,
      fieldGrid(ATK_FIELDS, "atk"),
      el("div", { class: "preset-sec-head" }, "防守方人物参数"),
      defBar,
      fieldGrid(DEF_FIELDS, "def", [defBonusField()]),
      forgottenSection(),
      el("div", { class: "preset-sec-head preset-sec-head-actions" }, [
        el("span", {}, "全局常量（不随模板变化）"),
        weightSection(),
      ]),
      // 四项数字输入 + 副手下拉同排；网格列宽不变，只有副手输入框单独加宽
      fieldGrid(GLOBAL_FIELDS, "globals", [offhandField()]),
      quanJiaoSection(),
      formulaDetails(),
      derivedSummary(),
    ]),
  ]);

  // 与武学查询页的「筛选条件」一致：手机端默认收起，桌面端默认展开
  if (window.innerWidth <= 768) panel.classList.add("collapsed");
  return panel;
}

function formulaDetails() {
  return el("details", { class: "calc-formula" }, [
    el("summary", {}, "计算公式与口径说明（来自「计算(隐脉版)」/「计算」）"),
    el("div", { class: "calc-formula-list" }, [
      el("div", {}, "有效根骨 = 先天根骨 + 内功等级/20（内功等级 1100）；内力上限 = 11000×(2 + 0.01×有效根骨 + 0.003×有效臂力 + 0.003×有效身法) + 经脉属性内力加成"),
      el("div", {}, "面板攻击 = ROUND(((准备等级×0.03×攻击系数 + 内力上限/20 + 10 + 经验^0.4)×(1+0.02×有效臂力) + 加力值×加力攻击系数×(1+准备等级/500)×(0.001×有效臂力+0.49))×(1 + 经脉天赋攻击加成/100) + 经脉属性攻击加成 + 神兵加攻击, 0)"),
      el("div", {}, "面板防御力 = (5×(招架等级 + 基本招架/2)×防御系数/120 + 防守方人物经验^0.4 + 10)×(1.35 + 防守方有效身法/200)×(1 + 经脉天赋防御加成/100) + 经脉属性防御加成"),
      el("div", {}, "拳脚判定与「武学技能查询」页的「武学类型」筛选一致：skill.methods 按逗号拆分后含 1（拳脚），不再使用装备字段 weapontype；weapontype 只用于展开该武学可配的神兵。"),
      el("div", {}, "面板伤害 = 加力值×加力伤害系数/80 + 伤害基准 + 经脉伤害力。非拳脚行：伤害基准 = 该神兵伤害（基础伤害 + DAMAGE 特性公式值）；拳脚行没有神兵伤害力，直接加固定 460（文档 Q3「拳脚伤害」，不随全局「武器基础伤害」变化）。"),
      el("div", {}, "气血伤害 = 实战隐脉×8×(伤害系数 + 面板攻击×(1+招均攻击)×伤害系数/1000)/(1+面板防御力/1000)×部位系数"),
      el("div", {}, "气血上限伤害 = 实战隐脉×(面板伤害 + 神兵伤害力 + 招均伤害 − 面板防护力×0.3)×100/(面板防护力+100)×部位系数。非拳脚行的「神兵伤害力」取该神兵伤害（表格此处固定加 460，本页改为随神兵变化）；拳脚行的「神兵伤害力」取 0。"),
      el("div", {}, "总伤害 = (气血伤害 + 气血上限伤害 + 神兵附伤)×(1 + 最终伤害乘区) + 持续伤害；最终伤害乘区 = Σ(降目标防御 + 提升自身气血攻击，各自乘泊松覆盖率) + 拳脚固定 0.1 左右互搏，所有来源加算，不连乘也不取最大。降防不改面板防御力；持续类伤害（流血）不吃任何伤害加成；隐脉已在气血伤害/上限伤害内部单独乘，且不影响附伤。覆盖率 = 1 − exp(−触发概率 × 出手频率 × 命中率 × 持续时间)。「降目标攻速」类不计入伤害乘数。每100体力攻击总伤害 = 总伤害×体力恢复速度/每次攻击消耗体力"),
      el("div", {}, "体力恢复速度 = MIN((有效身法+550)×(攻速系数+80)/1140, 150) × (1 + 重量加速档位 + 神兵特性加速)"),
      el("div", {}, "实际命中率 = (1 − 战斗闪避×0.7/(战斗闪避×0.7+战斗命中))×(1 − 战斗招架×1.2/(战斗招架×1.2+战斗命中×0.85))"),
      el("div", {}, "秒伤 = 每100体力攻击总伤害×实际命中率；消耗帧数 = ROUNDUP((前摇+后摇)×100×40/3/体力恢复速度, 0)；秒伤(30帧) = 总伤害×30/消耗帧数×实际命中率"),
      el("div", {}, "网络延迟：RTT帧数 = CEILING(网络延迟/33.333, 1)；等效额外体力 = RTT帧数×体力恢复速度/40；有效体力消耗 = 每次攻击消耗体力 + 等效额外体力，满体总伤/秒伤/秒伤(30帧)均由它重算；消耗帧数 = 原帧数 + RTT帧数"),
      el("div", {}, "重量加速 6 档：有效臂力 ≤ 重量/2 → −0.2；≤ 重量 → −0.15；≤ 2×重量 → −0.1；≤ 5×重量 → −0.05；≤ 10×重量 → 0；> 10×重量 → +0.2。拳脚与暗器不加速不减速。"),
      el("div", {}, "神兵基础伤害：通用 460；九节鞭、杆子鞭按 410（本身无法达到 460，非特性影响），长枪按 420（确认）。狼牙棒「狼牙」等附伤按「触发概率 × 效果值」计入总伤害，并对所有该神兵的行生效。"),
      el("div", {}, "拳脚主副手：副手只用自己的「招式平均攻击系数」「招式平均伤害系数」，面板攻击/面板伤害/命中/前后摇/实战隐脉等全部沿用主手；气血伤害 =（主手 + 副手）× 0.8，上限伤害 =（主手 + 副手）× 0.6，结果表只展示合并后的一行。神兵列显示【主手分支/副手分支】，无 wxclassify 分类的一侧显示「无」；总计行 R40 的破防加算与固定 0.1 左右互搏已在最终伤害乘区中实现。"),
      el("div", {}, "副手选择为全局常量，不随人物模板变化；互备开关打开时，有互备拳脚的拳脚行强制使用绑定的互备武学（优先级更高），无互备的行仍用所选副手；派生量始终显示所选副手的两个招式均值。底层招式均值按完整精度计算，派生量卡片保留 2 位小数显示。"),
      el("div", {}, "过滤：给定 id / 门派列表永久过滤；taiquan2（重光教）已从永久黑名单移除，改由「显示NPC武学」开关控制；合气道等门派照常过滤。"),
      el("div", {}, "拳脚特性：五个分支各配三个槽位的谙 / 浅谙特性、槽位等级与谙技值。拳脚行按主手 skill.wxclassify 与实际副手的 wxclassify 各取一套分支，六个槽位全部生效（同分支也叠加两次）；无分类（wxclassify=0）的一侧不享受特性。公式变量 currjqdamage 取各自分支的谙技值，z1/z2/z3 取该特性的槽位参数。"),
      el("div", {}, "拳脚特性结算：conditiontype=0 的 HIT / ATK 走面板加成，DEF / PARRY / DODGE 沿用神兵口径忽略；DEF 特性值单独用于防守方「拳脚特性防御加成」下拉（掌 / 掌+腿，加在面板防御力上）。conditiontype=2/3 的 formula 为触发概率、Effect.arg2 为效果值，按 arg1 映射到附伤、降防、提升自身气血攻击、晕迷、减益等通道，覆盖率沿用泊松 1−exp(−λD)。降防与提升气血攻击在最终伤害乘区里加算；持续类伤害（流血）单独加在乘区之外。"),
      el("div", {}, "恢复气血：仅 arg1=qi 且作用于自己的特性（神兵血饮 / 阵勇、拳脚 XXSB2 类）参与，回复内力与内省不计。按附伤同通道折算「触发概率 × 回血量」为每次攻击期望回血，再乘出手频率与命中率得到秒伤增量；按确认只在对比弹窗的「对比后」秒伤中体现，主表秒伤保持不变，弹窗卡片下方单独标出回血贡献值。"),
    ]),
  ]);
}

// 派生量卡片右上角的公式说明入口：实心圆 + 白色 i，圆底色由 CSS 主题变量 --accent 决定
const DERIVED_HELP_ICON = `
<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <circle class="dps-help-disc" cx="12" cy="12" r="11"/>
  <circle class="dps-help-i" cx="12" cy="7.1" r="1.35"/>
  <path class="dps-help-i-stem" d="M12 10.5v7.3"/>
</svg>`;

function derivedSummary() {
  return el("div", { class: "dps-derived" }, [
    el("div", { class: "preset-sec-head dps-derived-head" }, [
      "当前派生量",
      el("span", { class: "dps-derived-hint" }, "点击卡片右上角的图标查看计算公式与代入过程"),
    ]),
    el("div", { class: "dps-derived-grid", id: "dpsDerived" }, "计算中..."),
  ]);
}

// 搜索框右侧的清空入口：灰色圆底 + ×，hover 时随主题强调色变化
const SEARCH_CLEAR_ICON = `
<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <circle class="dps-clear-disc" cx="12" cy="12" r="10"/>
  <path class="dps-clear-cross" d="M8.6 8.6l6.8 6.8M15.4 8.6l-6.8 6.8"/>
</svg>`;

function syncMethodFilterUI() {
  if (!methodFilterUI) return;
  const names = [...selectedMethods].map((id) => METHOD_NAMES[id] || id);
  methodFilterUI.button.textContent = names.length ? names.join("、") : "全部";
  methodFilterUI.button.title = methodFilterUI.button.textContent;
  for (const [id, cb] of methodFilterUI.checkboxes) cb.checked = selectedMethods.has(id);
}

function methodFilterField() {
  const button = el("button", {
    class: "dps-combo-input dps-method-btn",
    id: "dps-method-input",
    type: "button",
  }, "全部");
  const caret = el("span", { class: "dps-combo-caret", "aria-hidden": "true" }, "▾");
  const menu = el("div", { class: "dps-combo-list dps-method-menu hidden" });
  const checkboxes = new Map();
  for (const [id, name] of Object.entries(METHOD_NAMES)) {
    const cb = el("input", { type: "checkbox", value: id });
    cb.addEventListener("change", () => {
      if (cb.checked) selectedMethods.add(id);
      else selectedMethods.delete(id);
      syncMethodFilterUI();
      applyFilters();
    });
    checkboxes.set(id, cb);
    menu.appendChild(el("label", { class: "dps-combo-option dps-method-option" }, [
      cb,
      el("span", { class: "dps-method-option-label" }, name),
    ]));
  }
  menu.appendChild(el("button", {
    class: "btn btn-ghost btn-sm dps-method-clear",
    type: "button",
    onclick: () => {
      selectedMethods = new Set();
      syncMethodFilterUI();
      applyFilters();
    },
  }, "清空选择"));
  const place = () => {
    const r = button.getBoundingClientRect();
    menu.style.position = "fixed";
    menu.style.left = `${r.left}px`;
    menu.style.top = `${r.bottom + 4}px`;
    menu.style.width = `${r.width}px`;
  };
  const wrap = el("div", { class: "calc-field dps-combo-field dps-method-field" }, [
    el("label", { for: button.id }, "武学类型"),
    el("div", { class: "dps-combo" }, [button, caret, menu]),
  ]);
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = menu.classList.contains("hidden");
    menu.classList.toggle("hidden", !opening);
    if (opening) place();
  });
  document.addEventListener("click", (e) => {
    if (!wrap.contains(e.target)) menu.classList.add("hidden");
  });
  window.addEventListener("resize", () => {
    if (!menu.classList.contains("hidden")) place();
  });
  // 菜单是 fixed 定位，页面滚动时不会跟随按钮；直接收起，避免浮在表格上。
  // 菜单内部滚动不关闭。
  window.addEventListener("scroll", (e) => {
    if (wrap.contains(e.target)) return;
    menu.classList.add("hidden");
  }, true);
  methodFilterUI = { button, menu, checkboxes };
  syncMethodFilterUI();
  return wrap;
}

function toolbarSection() {
  const npcToggle = el("input", { type: "checkbox", id: "dps-show-npc" });
  npcToggle.checked = state.showNpc;
  npcToggle.addEventListener("change", () => {
    state.showNpc = !!npcToggle.checked;
    refreshOffhandOptions();
    saveState();
    renderAll();
  });

  // 平衡耗内速度：只下调超过参考值的行，按行虚拟调整加力值
  balanceNeiliInput = el("input", { type: "checkbox", id: "dps-balance-neili" });
  balanceNeiliInput.checked = state.balanceNeili;
  balanceNeiliInput.addEventListener("change", () => {
    state.balanceNeili = !!balanceNeiliInput.checked;
    saveState();
    renderAll();
  });

  // 「互备拳脚使用绑定副手」：默认关，打开后 combob 优先于全局副手选择
  comboOffhandInput = el("input", { type: "checkbox", id: "dps-use-combo-offhand" });
  comboOffhandInput.checked = state.useComboOffhand;
  comboOffhandInput.addEventListener("change", () => {
    state.useComboOffhand = !!comboOffhandInput.checked;
    saveState();
    renderAll();
  });
  // 三个独立开关合并成一组复选框，移动端一行三等分；每个开关悬停各自显示完整说明
  const optionToggleGroup = el(
    "div",
    { class: "dps-option-toggles", role: "group", "aria-label": "筛选与计算开关" },
    [
      { input: npcToggle, text: "NPC武学", tip: "显示NPC武学" },
      { input: balanceNeiliInput, text: "平衡耗内", tip: "平衡各武学耗内速度" },
      { input: comboOffhandInput, text: "互备副手", tip: "有互备拳脚的武学使用互备拳脚作为副手" },
    ].map(({ input, text, tip }) => {
      input.setAttribute("aria-label", tip);
      return el("label", { class: "dps-toggle", for: input.id }, [
        input,
        el("span", { class: "dps-toggle-text" }, text),
        el("span", { class: "dps-toggle-tip", "aria-hidden": "true" }, tip),
      ]);
    }),
  );

  const viewRadios = WEAPON_VIEW_MODES.map((mode) => {
    const radio = el("input", {
      type: "radio",
      name: "dps-weapon-view",
      value: mode.value,
      id: `dps-view-${mode.value}`,
    });
    radio.checked = state.weaponView === mode.value;
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      state.weaponView = mode.value;
      saveState();
      renderAll();
    });
    return el("label", { class: "calc-check", for: radio.id }, [
      radio,
      el("span", { class: "dps-view-label" }, mode.label),
    ]);
  });
  const weaponViewGroup = el(
    "div",
    { class: "dps-weapon-view", role: "radiogroup", "aria-label": "神兵显示范围" },
    viewRadios,
  );

  const searchInput = el("input", {
    type: "text",
    class: "search-input dps-search-input",
    id: "dps-search",
    placeholder: "搜索武学名称 / 门派 / 神兵...",
  });
  const clearBtn = el("button", {
    type: "button",
    class: "dps-search-clear hidden",
    id: "dps-search-clear",
    title: "清空搜索",
    "aria-label": "清空搜索",
    html: SEARCH_CLEAR_ICON,
  });
  const syncClearBtn = () => clearBtn.classList.toggle("hidden", !searchInput.value);
  clearBtn.addEventListener("click", () => {
    searchInput.value = "";
    state.search = "";
    syncClearBtn();
    applyFilters();
    searchInput.focus();
  });
  searchInput.addEventListener("input", () => {
    state.search = searchInput.value.trim();
    syncClearBtn();
    applyFilters();
  });

  const compareBtn = el("button", {
    class: "btn btn-primary btn-sm",
    type: "button",
    id: "dps-compare-btn",
    disabled: "disabled",
    onclick: openCompare,
  }, "对比选中 (0/2)");
  const copyBtn = el("button", {
    class: "btn btn-ghost btn-sm",
    type: "button",
    onclick: copyTable,
  }, "复制表格");
  const statsEl = el("span", { class: "stats-info", id: "dpsStats" }, "加载数据中...");
  // 复制按钮固定在标题栏右侧（桌面端 / 移动端一致）
  const headerEl = el("div", { class: "filter-panel-header calc-static calc-table-header" }, [
    el("div", { class: "filter-panel-title" }, "武学秒伤排行"),
    copyBtn,
  ]);
  const toolbarRow = el("div", { class: "dps-toolbar-row" }, [
    referenceField(),
    methodFilterField(),
    el("div", { class: "search-bar dps-search-bar" }, [
      el("span", { class: "search-icon", html: "&#128269;" }),
      searchInput,
      clearBtn,
    ]),
    statsEl,
  ]);
  const tableActions = el("div", { class: "dps-table-actions calc-toolbar" }, [
    weaponViewGroup,
    optionToggleGroup,
    compareBtn,
  ]);

  // 移动端：统计信息移到对比选中按钮下方（布局保持原样）；
  // 桌面端：统计信息移到标题栏右侧（标题与复制按钮之间）；
  // 宽屏（≥1360px）：档位/开关/对比并入筛选行成单行工具栏，窄桌面保持两行
  const mobileMedia = window.matchMedia("(max-width: 768px)");
  const wideMedia = window.matchMedia("(min-width: 1360px)");
  const applyToolbarPlacement = () => {
    if (mobileMedia.matches) {
      tableActions.append(weaponViewGroup, optionToggleGroup, compareBtn, statsEl);
    } else {
      headerEl.insertBefore(statsEl, copyBtn);
      if (wideMedia.matches) toolbarRow.append(weaponViewGroup, optionToggleGroup, compareBtn);
      else tableActions.append(weaponViewGroup, optionToggleGroup, compareBtn);
    }
  };
  applyToolbarPlacement();
  const watchToolbarMq = (mq) => {
    if (mq.addEventListener) mq.addEventListener("change", applyToolbarPlacement);
    else mq.addListener(applyToolbarPlacement);
  };
  watchToolbarMq(mobileMedia);
  watchToolbarMq(wideMedia);

  return el("section", { class: "filter-panel" }, [
    headerEl,
    el("div", { class: "filter-panel-content" }, [
      toolbarRow,
      tableActions,
      el("p", { class: "calc-hint" }, "点击列头排序；选参照武学后「秒伤」列显示与其互相施加减益后的相对差值；勾选两行后点「对比选中」查看详细结果。"),
      el("div", { class: "dps-table-wrap", id: "dpsTableWrap" }, [
        el("table", { class: "passive-table calc-table dps-table", id: "dpsTable" }),
      ]),
      el("div", { class: "calc-empty hidden", id: "dpsEmpty" }, "没有可展示的数据"),
    ]),
  ]);
}

function buildPage() {
  const app = document.getElementById("app");
  clearChildren(app);
  app.appendChild(el("h1", { class: "page-title" }, "秒伤计算"));
  app.appendChild(
    el("p", { class: "page-subtitle", id: "dpsDataDate" }, "数据日期：加载中..."),
  );
  app.appendChild(paramsSection());
  app.appendChild(toolbarSection());
}

/* ==================== 渲染 ==================== */

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    readInputs();
    saveState();
    renderAll();
  }, 80);
}

function renderAll() {
  if (!skillData) return;
  readInputs();
  selectedKeys = selectedKeys.filter((k) => allRows.some((r) => r.key === k));
  // 防守方「拳脚特性防御加成」取当前掌 / 腿分支 DEF 特性公式值
  const defValues = quanjiaoCatalog
    ? getQuanJiaoDefValues(state.globals.quanjiao, quanjiaoCatalog, state.atk, state.globals)
    : {};
  refreshQjDefBonusLabels(defValues);
  const quanjiaoDefBonus = getQuanJiaoDefBonus(state.globals.qjDefBonus, defValues);
  const specCtx = deriveContext(state.atk, state.def, state.globals, {
    forgotten: state.defForgotten,
    quanjiaoDefBonus,
  });
  const quanjiaoSpecMap = quanjiaoCatalog
    ? buildQuanJiaoSpecMap({
        config: state.globals.quanjiao,
        catalog: quanjiaoCatalog,
        activeZhaoData,
        ctx: specCtx,
      })
    : null;
  const result = buildAllRows({
    skillData,
    skillAutoData,
    weaponSpecialsData,
    activeZhaoData,
    atk: state.atk,
    def: state.def,
    globals: state.globals,
    showNpc: state.showNpc,
    // 候选行先全部算出，参照相对秒伤算完后再按当前档位挑最优 / 次优
    weaponView: "all",
    forgotten: state.defForgotten,
    useComboOffhand: state.useComboOffhand,
    balanceNeili: state.balanceNeili,
    quanjiaoSpecMap,
    quanjiaoDefBonus,
  });
  const rawRows = result.rows;
  lastCtx = result.ctx;
  refreshWeightTiers(result.ctx);
  // 排名必须基于全部候选行的相对秒伤，不能先按旧秒伤裁掉神兵
  computeRelativeDps(rawRows);
  allRows = applyWeaponView(rawRows);
  // 参照行若不在当前视图档位里，回落为无参照并按原秒伤重排
  if (state.refRowKey && !allRows.some((r) => r.key === state.refRowKey)) {
    state.refRowKey = "";
    allRows = applyWeaponView(rawRows);
  }
  refreshRefOptions();
  updateReferenceDps();
  renderDerived(result.ctx);
  applyFilters();
}

// 参照武学：每行与参照互相施加减益后重算，差值取双方「对比后」秒伤（含回血折算）。
// 参照自身固定为 0；未选参照时 relativeDps 为 null。
function computeRelativeDps(rows) {
  const refRow = rows.find((r) => r.key === state.refRowKey);
  if (!refRow) {
    for (const r of rows) r.relativeDps = null;
    return;
  }
  for (const r of rows) {
    if (r === refRow) {
      r.relativeDps = 0;
      continue;
    }
    try {
      const cmp = calcCompare(r, refRow, lastCtx, state.globals);
      r.relativeDps =
        (cmp.resultA.dps + cmp.healDpsA) - (cmp.resultB.dps + cmp.healDpsB);
    } catch {
      r.relativeDps = 0;
    }
  }
}

function updateReferenceDps() {
  computeRelativeDps(allRows);
}

// 最优 / 次优神兵：按武学分组；有参照时按相对秒伤排序，无参照时按原秒伤排序。
// 参照行相对秒伤固定 0，正常参与排名。
function applyWeaponView(rows) {
  if (state.weaponView === "all") return rows;
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.id)) groups.set(r.id, []);
    groups.get(r.id).push(r);
  }
  const keep = state.weaponView === "top2" ? 2 : 1;
  const key = state.refRowKey ? "relativeDps" : "dps";
  const out = [];
  for (const group of groups.values()) {
    group.sort(
      (a, b) =>
        ((Number(b[key]) || 0) - (Number(a[key]) || 0)) ||
        ((Number(b.dps) || 0) - (Number(a.dps) || 0)),
    );
    out.push(...group.slice(0, keep));
  }
  return out;
}

function renderDerived(ctx) {
  const box = document.getElementById("dpsDerived");
  if (!box) return;
  const off = ctx.offhand;
  const offName = off?.name || "—";
  // 第 4 项是显示模式：默认取整 / cnUnit 用中文大数单位 / fixed2 保留 2 位小数 / precise 不取整
  const items = [
    ["effectiveArmStrength", "有效臂力", ctx.effectiveArmStrength],
    ["prepSkillLevel", "准备武学等级", ctx.prepSkillLevel],
    ["characterExp", "人物经验", ctx.characterExp, "cnUnit"],
    ["effectiveDex", "有效身法", ctx.effectiveDex],
    ["panelDefense", "面板防御力", ctx.panelDefense],
    ["parryPower", "招架力", ctx.parryPower],
    ["dodgePower", "闪避力", ctx.dodgePower],
    ["baseRestore", "基础体力恢复速度", ctx.baseRestore],
    ["battleMeridian", "实战隐脉", ctx.battleMeridian, "precise"],
    // 始终显示全局下拉框选中的副手；互备开关只影响表格行，不改变这两张卡片
    ["offAvgAtk", `招式攻击系数（${offName}）`, off?.avgAtk, "fixed2"],
    ["offAvgDam", `招式附加伤害（${offName}）`, off?.avgDam, "fixed2"],
  ];
  clearChildren(box);
  for (const [key, label, value, mode] of items) {
    // tooltip 一律保留原始精确值，卡片显示按上面的模式格式化。
    const precise = !Number.isFinite(value)
      ? "—"
      : mode === "fixed2" || mode === "cnUnit" || mode === "precise"
        ? String(value)
        : value.toLocaleString("zh-CN", { maximumFractionDigits: 4 });
    const text = !Number.isFinite(value)
      ? "—"
      : mode === "cnUnit"
        ? formatChineseNumber(value)
        : mode === "fixed2"
          ? value.toFixed(2)
          : mode === "precise"
            ? String(value) // 实战隐脉：与计算过程一致，不取整
            : value.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
    const help = el("button", {
      class: "dps-help-btn",
      type: "button",
      title: `查看「${label}」的计算公式`,
      "aria-label": `查看${label}的计算公式`,
      html: DERIVED_HELP_ICON,
      onclick: () => showDerivedFormulaModal(ctx, key),
    });
    box.appendChild(
      el("div", { class: "dps-derived-item" }, [
        help,
        el("span", { class: "dps-derived-label" }, label),
        el("span", { class: "dps-derived-value", title: precise }, text),
      ]),
    );
  }
}

function applyFilters() {
  const q = state.search.toLowerCase();
  let rows = allRows;
  if (selectedMethods.size) {
    rows = rows.filter((r) =>
      String(r.methods || "")
        .split(",")
        .map((m) => m.trim())
        .some((m) => selectedMethods.has(m)),
    );
  }
  if (q) {
    rows = rows.filter((r) =>
      `${r.name} ${r.family} ${r.damageAttr} ${r.weaponDisplay || r.weapon} ${r.id}`.toLowerCase().includes(q),
    );
  }
  const dir = state.sortDir === "asc" ? 1 : -1;
  const key = state.sortKey;
  const valueOf = (r) => (key === "dps" && state.refRowKey ? r.relativeDps : r[key]);
  rows = [...rows].sort((a, b) => {
    const av = valueOf(a), bv = valueOf(b);
    if (typeof av === "string" || typeof bv === "string") {
      return String(av ?? "").localeCompare(String(bv ?? ""), "zh") * dir;
    }
    return ((Number(av) || 0) - (Number(bv) || 0)) * dir;
  });
  viewRows = rows;
  renderTable();
}

function renderTable() {
  const table = document.getElementById("dpsTable");
  const wrap = document.getElementById("dpsTableWrap");
  const empty = document.getElementById("dpsEmpty");
  const stats = document.getElementById("dpsStats");
  if (!table || !wrap || !empty) return;

  if (stats) {
    const mode = WEAPON_VIEW_MODES.find((m) => m.value === state.weaponView) || WEAPON_VIEW_MODES[0];
    const refRow = allRows.find((r) => r.key === state.refRowKey);
    const refText = refRow
      ? ` · 参照 ${refRow.name} · ${refRow.weaponDisplay || refRow.weapon || "拳脚"}`
      : "";
    stats.textContent = `共 ${viewRows.length} / ${allRows.length} 条（${mode.summary}）${refText} · 双击任意行查看计算详情`;
  }
  updateCompareButton();

  if (!viewRows.length) {
    table.innerHTML = "";
    wrap.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  empty.classList.add("hidden");

  // 表头只在首次创建，之后仅更新文字与排序箭头
  if (!table.tHead) {
    const head = ["<th class=\"dps-check-col\"></th>"];
    for (const col of TABLE_COLUMNS) {
      const cls = `${col.type === "text" ? "" : "num "}dps-sort-th${col.accent ? " dps-accent-col" : ""}`;
      head.push(`<th class="${cls}" data-sort="${col.key}" title="点击排序"></th>`);
    }
    table.innerHTML = `<thead><tr>${head.join("")}</tr></thead><tbody></tbody>`;
  }
  for (const th of table.tHead.querySelectorAll("th.dps-sort-th")) {
    const col = TABLE_COLUMNS.find((c) => c.key === th.dataset.sort);
    const active = state.sortKey === col.key;
    const label = col.key === "dps" && state.refRowKey ? "相对秒伤" : col.label;
    th.textContent = label + (active ? (state.sortDir === "asc" ? " ▲" : " ▼") : "");
  }

  // 行复用：只更新变化了的文本与类名，不整表 innerHTML 重建
  const tbody = table.tBodies[0];
  const existing = new Map([...tbody.rows].map((tr) => [tr.dataset.key, tr]));
  const ordered = [];
  for (const r of viewRows) {
    let tr = existing.get(r.key);
    if (!tr) {
      tr = document.createElement("tr");
      tr.dataset.key = r.key;
      for (let i = 0; i <= TABLE_COLUMNS.length; i++) tr.appendChild(document.createElement("td"));
      tr.cells[0].className = "dps-check-col";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "dps-row-check";
      cb.dataset.key = r.key;
      tr.cells[0].appendChild(cb);
    } else {
      existing.delete(r.key);
    }
    const checked = selectedKeys.includes(r.key);
    tr.classList.toggle("dps-selected", checked);
    tr.cells[0].firstChild.checked = checked;

    for (let i = 0; i < TABLE_COLUMNS.length; i++) {
      const col = TABLE_COLUMNS[i];
      const td = tr.cells[i + 1];
      const cls = `${col.type === "text" ? "" : "num "}${col.accent ? "calc-metric-cell dps-accent-col" : ""}`;
      if (col.key === "dps" && state.refRowKey) {
        const rel = Number(r.relativeDps) || 0;
        const rounded = Math.abs(rel) < 0.5 ? 0 : Math.round(rel);
        const nextCls = `${cls}${rounded > 0 ? " dps-rel-up" : rounded < 0 ? " dps-rel-down" : ""}`;
        const text = (rounded > 0 ? "+" : "") + formatNumber(rounded, 0);
        if (td.className !== nextCls) td.className = nextCls;
        if (td.textContent !== text) td.textContent = text;
        if (td.title !== "相对参照武学的秒伤差值") td.title = "相对参照武学的秒伤差值";
      } else {
        const text = fmt(r[col.key], col, r);
        if (td.className !== cls) td.className = cls;
        if (td.textContent !== text) td.textContent = text;
        if (td.hasAttribute("title")) td.removeAttribute("title");
      }
    }
    ordered.push(tr);
  }
  for (const tr of existing.values()) tr.remove();
  // 勾选/取消时行内容与顺序都没变：不要重插 DOM，否则滚动锚点会丢失、表格跳回顶部。
  const sameOrder =
    tbody.children.length === ordered.length &&
    ordered.every((tr, i) => tbody.children[i] === tr);
  if (!sameOrder) {
    const wrap = document.getElementById("dpsTableWrap");
    const scrollTop = wrap?.scrollTop ?? 0;
    const frag = document.createDocumentFragment();
    for (const tr of ordered) frag.appendChild(tr);
    tbody.appendChild(frag);
    if (wrap && wrap.scrollTop !== scrollTop) wrap.scrollTop = scrollTop;
  }
}

// 表格事件只绑定一次（表格元素本身不随重绘替换）
function bindTableEvents() {
  const table = document.getElementById("dpsTable");
  if (!table || table.dataset.bound) return;
  table.dataset.bound = "1";
  table.addEventListener("click", (e) => {
    const th = e.target.closest("th.dps-sort-th");
    if (!th) return;
    const k = th.dataset.sort;
    if (state.sortKey === k) {
      state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
    } else {
      state.sortKey = k;
      state.sortDir = "desc";
    }
    saveState();
    applyFilters();
  });
  table.addEventListener("change", (e) => {
    const cb = e.target.closest(".dps-row-check");
    if (cb) toggleSelect(cb.dataset.key, cb.checked);
  });
  table.addEventListener("dblclick", (e) => {
    if (e.target.closest("input, button, a")) return;
    const tr = e.target.closest("tr[data-key]");
    if (!tr || !lastCtx) return;
    const row = allRows.find((r) => r.key === tr.dataset.key);
    if (row) showDpsRowDetailModal(row, lastCtx, state.globals);
  });
}

function toggleSelect(key, checked) {
  if (checked) {
    if (!selectedKeys.includes(key)) selectedKeys.push(key);
    if (selectedKeys.length > 2) selectedKeys.shift(); // 只保留最近两行
  } else {
    selectedKeys = selectedKeys.filter((k) => k !== key);
  }
  renderTable();
}

function updateCompareButton() {
  const btn = document.getElementById("dps-compare-btn");
  if (!btn) return;
  btn.textContent = `对比选中 (${selectedKeys.length}/2)`;
  if (selectedKeys.length === 2) btn.removeAttribute("disabled");
  else btn.setAttribute("disabled", "disabled");
}

function openCompare() {
  if (selectedKeys.length !== 2 || !lastCtx) return;
  const rowA = allRows.find((r) => r.key === selectedKeys[0]);
  const rowB = allRows.find((r) => r.key === selectedKeys[1]);
  if (!rowA || !rowB) return;
  showDpsCompareModal(rowA, rowB, lastCtx, state.globals);
}

/* ==================== 操作 ==================== */

function resetParams() {
  state.atk = { ...ATK_DEFAULTS };
  state.def = { ...DEF_DEFAULTS };
  // 含副手 offhand（昆仑掌）、五分支拳脚特性默认值、防守方防御加成默认不选
  state.globals = { ...GLOBAL_DEFAULTS, weights: {}, quanjiao: defaultQuanJiaoConfig(), qjDefBonus: "" };
  state.defForgotten = false;
  state.useComboOffhand = false;
  state.balanceNeili = false;
  state.refRowKey = "";
  selectedMethods = new Set();
  syncMethodFilterUI();
  if (balanceNeiliInput) balanceNeiliInput.checked = false;
  refCombo?.setValue();
  savedParry = null;
  applyParamsToInputs("atk");
  applyParamsToInputs("def");
  applyParamsToInputs("globals");
  syncWeightInputs();
  syncQuanJiaoInputs();
  applyForgottenUI();
  offhandCombo?.setValue();
  if (comboOffhandInput) comboOffhandInput.checked = false;
  saveState();
  renderAll();
  toast("已恢复默认参数（人物模板未改动）", "success", 1800);
}

function copyTable() {
  if (!viewRows.length) {
    toast("没有可复制的内容", "info", 1500);
    return;
  }
  const lines = [
    TABLE_COLUMNS.map((c) => (c.key === "dps" && state.refRowKey ? "相对秒伤" : c.label)).join("\t"),
    ...viewRows.map((r) =>
      TABLE_COLUMNS.map((c) => {
        if (c.key === "weapon") return r.weaponDisplay || r.weapon || "";
        if (c.key === "dps" && state.refRowKey) {
          const rel = Number(r.relativeDps) || 0;
          return (rel > 0 ? "+" : "") + (Math.abs(rel) < 0.5 ? "0" : String(Math.round(rel)));
        }
        return c.type === "text" ? r[c.key] : (Number.isFinite(r[c.key]) ? String(Number(r[c.key].toFixed(4))) : "");
      }).join("\t"),
    ),
  ];
  const text = lines.join("\n");
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => toast("表格已复制", "success", 1500))
      .catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  document.body.removeChild(ta);
  toast(ok ? "表格已复制" : "复制失败，请手动选择表格", ok ? "success" : "error", 1600);
}

/* ==================== 初始化 ==================== */

async function init() {
  initHeader("dps").catch(() => {});
  loadState();
  buildPage();
  bindTableEvents();
  applyParamsToInputs("atk");
  applyParamsToInputs("def");
  applyParamsToInputs("globals");
  applyForgottenUI();

  const table = document.getElementById("dpsTable");
  if (table) table.innerHTML = '<tbody><tr><td class="dps-loading">数据加载中...</td></tr></tbody>';

  try {
    const versionInfo = await loadVersion().catch(() => null);
    const dateEl = document.getElementById("dpsDataDate");
    if (dateEl) {
      dateEl.textContent = `数据日期：${versionInfo?.version || "加载中..."}`;
    }
    const [skill, skillAuto, weaponSpecials, activeZhao, character, characterPool] = await Promise.all([
      loadResource("skill"),
      loadResource("skillAuto"),
      loadResource("weaponSpecials"),
      loadResource("activeZhao").catch(() => null),
      loadResource("character"),
      loadResource("characterPool"),
    ]);
    skillData = skill;
    skillAutoData = skillAuto;
    weaponSpecialsData = weaponSpecials;
    activeZhaoData = activeZhao;
    characterData = character;
    characterPoolData = characterPool;
    quanjiaoCatalog = buildQuanJiaoCatalog(characterData, characterPoolData);
    refreshOffhandOptions();
    refreshQuanJiaoOptions();
    syncQuanJiaoInputs();
    renderAll();
  } catch (err) {
    if (table) {
      table.innerHTML = `<tbody><tr><td class="dps-loading">数据加载失败：${escapeHtml(err?.message || "未知错误")}</td></tr></tbody>`;
    }
    toast("数据加载失败，请稍后重试", "error", 2500);
  }
}

document.addEventListener("DOMContentLoaded", init);
