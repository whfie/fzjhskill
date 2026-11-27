// 拳脚特性「一 / 二 / 三槽」下拉框
// 原生 select 的选项由浏览器绘制，无法在悬停时展示特性描述，这里用轻量 combobox 替代：
//  - 收起态外观与原来的 .dps-qj-select 完全一致，宽度仍由表格列决定；
//  - 展开后每个选项悬停会弹出描述卡片（分支 + 特性名 + character.json 的 text）；
//  - 列表按视口定位，避免被参数面板 / 表格的 overflow 裁掉。
import { el, clearChildren } from "../utils/dom.js";

let listEl = null;
let tipEl = null;
let openApi = null;
let activeIndex = -1;
let items = [];

const SLOT_LABELS = ["一", "二", "三"];

function ensureLayer() {
  if (listEl) return;
  listEl = el("div", { class: "dps-qj-list hidden", role: "listbox" });
  tipEl = el("div", { class: "dps-qj-tooltip hidden" });
  listEl.addEventListener("mouseleave", hideTip);
  document.body.appendChild(listEl);
  document.body.appendChild(tipEl);
  // 点击其它区域收起；列表内部的 mousedown 由选项自己处理，不会走到这里
  document.addEventListener("mousedown", (e) => {
    if (!openApi) return;
    if (listEl.contains(e.target) || openApi.node.contains(e.target)) return;
    closeList();
  });
  window.addEventListener("resize", closeList);
  document.addEventListener("scroll", (e) => {
    if (!openApi) return;
    if (e.target === listEl || listEl.contains(e.target)) return;
    closeList();
  }, true);
}

function hideTip() {
  if (tipEl) tipEl.classList.add("hidden");
}

function closeList() {
  if (openApi) {
    openApi.node.setAttribute("aria-expanded", "false");
    openApi = null;
  }
  if (listEl) listEl.classList.add("hidden");
  hideTip();
  activeIndex = -1;
  items = [];
}

function highlight() {
  items.forEach((item, i) => item.classList.toggle("is-active", i === activeIndex));
}

/**
 * @param {object} args
 *   branchLabel 分支中文名（掌 / 指 / 爪 / 拳 / 腿）
 *   slot        槽位 1 / 2 / 3
 *   value       当前选中的特性名
 *   onChange    选中变化后的回调（一般是 scheduleRender）
 * 返回 { node, value(get/set), setOptions(options) }
 */
export function createQJSlotSelect({ branchLabel, slot, value, onChange }) {
  ensureLayer();
  const slotLabel = SLOT_LABELS[slot - 1] || String(slot);
  let current = value || "";
  let options = [{ name: current, label: current, text: "" }];

  const textEl = el("span", { class: "dps-qj-slot-label" }, current);
  const caret = el("span", { class: "dps-qj-slot-caret", "aria-hidden": "true" }, "▾");
  const box = el("div", {
    class: "dps-qj-select dps-qj-slot",
    tabindex: "0",
    role: "combobox",
    "aria-expanded": "false",
    "aria-label": `${branchLabel}特性${slotLabel}槽`,
  }, [textEl, caret]);

  const find = (name) => options.find((o) => o.name === name);
  const tipOf = (o) => `${branchLabel}特性${o?.name || ""}${o?.text ? `（${o.text}）` : "（暂无描述）"}`;

  const syncBox = () => {
    textEl.textContent = current;
    box.title = tipOf(find(current));
  };

  const showTip = (o, item) => {
    clearChildren(tipEl);
    tipEl.appendChild(el("div", { class: "dps-qj-tip-title" }, `${branchLabel}特性 · ${o.name}`));
    tipEl.appendChild(el("div", { class: "dps-qj-tip-text" }, o.text || "（该特性暂无描述）"));
    tipEl.classList.remove("hidden");
    const lr = listEl.getBoundingClientRect();
    const ir = item.getBoundingClientRect();
    const w = tipEl.offsetWidth || 280;
    const h = tipEl.offsetHeight || 60;
    let left = lr.right + 8;
    if (left + w > window.innerWidth - 8) left = Math.max(8, lr.left - w - 8);
    const top = Math.max(8, Math.min(ir.top, window.innerHeight - h - 8));
    tipEl.style.left = `${left}px`;
    tipEl.style.top = `${top}px`;
  };

  const choose = (name) => {
    const changed = name !== current;
    current = name;
    syncBox();
    closeList();
    box.blur();
    if (changed && typeof onChange === "function") onChange(name);
  };

  const renderItems = () => {
    clearChildren(listEl);
    items = options.map((o, i) => {
      const selected = o.name === current;
      const item = el("div", {
        class: `dps-qj-option${selected ? " is-selected" : ""}${i === activeIndex ? " is-active" : ""}`,
        role: "option",
        "aria-selected": selected ? "true" : "false",
      }, o.label);
      item.addEventListener("mouseenter", () => {
        activeIndex = i;
        highlight();
        showTip(o, item);
      });
      item.addEventListener("mousedown", (e) => {
        e.preventDefault();
        choose(o.name);
      });
      listEl.appendChild(item);
      return item;
    });
  };

  const place = () => {
    const r = box.getBoundingClientRect();
    listEl.style.position = "fixed";
    listEl.style.left = `${r.left}px`;
    listEl.style.top = `${r.bottom + 4}px`;
    listEl.style.width = `${r.width}px`;
  };

  const openList = () => {
    if (openApi === api) { closeList(); return; }
    if (openApi) closeList();
    openApi = api;
    activeIndex = Math.max(0, options.findIndex((o) => o.name === current));
    renderItems();
    place();
    listEl.classList.remove("hidden");
    box.setAttribute("aria-expanded", "true");
  };

  const isOpen = () => openApi === api && !listEl.classList.contains("hidden");

  box.addEventListener("mousedown", (e) => {
    e.preventDefault();
    openList();
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen()) { openList(); return; }
      if (!options.length) return;
      activeIndex = e.key === "ArrowDown"
        ? (activeIndex + 1) % options.length
        : (activeIndex - 1 + options.length) % options.length;
      highlight();
      const item = items[activeIndex];
      if (item) {
        const top = item.offsetTop;
        const bottom = top + item.offsetHeight;
        if (top < listEl.scrollTop) listEl.scrollTop = top;
        else if (bottom > listEl.scrollTop + listEl.clientHeight) {
          listEl.scrollTop = bottom - listEl.clientHeight;
        }
        showTip(options[activeIndex], item);
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!isOpen()) { openList(); return; }
      const pick = options[activeIndex >= 0 ? activeIndex : 0];
      if (pick) choose(pick.name);
    } else if (e.key === "Escape") {
      closeList();
      box.blur();
    }
  });
  box.addEventListener("blur", () => { if (isOpen()) closeList(); });

  const api = {
    node: box,
    get value() { return current; },
    set value(v) {
      current = String(v ?? "");
      if (!options.some((o) => o.name === current)) {
        options = [{ name: current, label: current, text: "" }, ...options];
      }
      syncBox();
      if (isOpen()) renderItems();
    },
    setOptions(next) {
      options = (next || []).map((o) => ({ ...o }));
      if (current && !options.some((o) => o.name === current)) {
        options.unshift({ name: current, label: current, text: "" });
      }
      syncBox();
      if (isOpen()) renderItems();
    },
  };
  syncBox();
  return api;
}
