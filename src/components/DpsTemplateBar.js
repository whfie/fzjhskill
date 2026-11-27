// 秒伤计算页 - 人物模板工具条（攻击方 / 防守方各自独立）
// localStorage 结构：{ [id]: { name, params } }，默认模板 id 固定且不可删除。
import { el, clearChildren } from "../utils/dom.js";
import { Modal } from "./Modal.js";
import { toast } from "./Toast.js";
import {
  STORAGE_KEYS,
  DEFAULT_TEMPLATE_ID,
  DEFAULT_TEMPLATE_NAME,
} from "../data/dpsConstants.js";

function lsGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function lsSet(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    /* 存储不可用时忽略 */
  }
}

function newId() {
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function loadTemplates(side, defaults) {
  const key = side === "atk" ? STORAGE_KEYS.atkTemplates : STORAGE_KEYS.defTemplates;
  const data = lsGet(key, null);
  if (!data || typeof data !== "object" || !data[DEFAULT_TEMPLATE_ID]) {
    const init = {
      [DEFAULT_TEMPLATE_ID]: { name: DEFAULT_TEMPLATE_NAME, params: { ...defaults }, builtin: true },
    };
    lsSet(key, init);
    return init;
  }
  return data;
}

export function saveTemplates(side, data) {
  const key = side === "atk" ? STORAGE_KEYS.atkTemplates : STORAGE_KEYS.defTemplates;
  lsSet(key, data);
}

export function getActiveId(side) {
  const key = side === "atk" ? STORAGE_KEYS.atkActive : STORAGE_KEYS.defActive;
  return lsGet(key, DEFAULT_TEMPLATE_ID);
}

export function setActiveId(side, id) {
  const key = side === "atk" ? STORAGE_KEYS.atkActive : STORAGE_KEYS.defActive;
  lsSet(key, id);
}

function askName(title, initial, onOk) {
  const modal = new Modal({ title, size: "sm" });
  const input = el("input", {
    type: "text",
    class: "search-input",
    value: initial || "",
    placeholder: "请输入模板名称",
  });
  const body = el("div", { class: "dps-name-body" }, [
    el("label", { class: "dps-name-label" }, "模板名称"),
    input,
  ]);
  const submit = () => {
    const name = input.value.trim();
    if (!name) {
      toast("模板名称不能为空", "error", 1600);
      return;
    }
    modal.close();
    onOk(name);
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") submit();
  });
  modal.setBody(body);
  modal.setFooter([
    { text: "取消", variant: "btn-ghost", onClick: () => modal.close() },
    { text: "确定", variant: "btn-primary", onClick: submit },
  ]);
  modal.show();
  setTimeout(() => input.focus(), 30);
}

/**
 * 构建模板工具条。
 * @param {object} opts
 *  side: 'atk' | 'def'
 *  defaults: 该侧默认参数
 *  getParams(): 读取界面当前参数
 *  onApply(params): 把模板参数写回界面
 */
export function createTemplateBar(opts) {
  const { side, defaults, getParams, onApply } = opts;
  let templates = loadTemplates(side, defaults);
  let activeId = getActiveId(side);
  if (!templates[activeId]) activeId = DEFAULT_TEMPLATE_ID;

  const select = el("select", { class: "dps-tpl-select" });
  const hint = el("span", { class: "dps-tpl-hint" }, "");

  const refreshSelect = () => {
    clearChildren(select);
    Object.entries(templates).forEach(([id, t]) => {
      select.appendChild(
        el("option", { value: id }, t.builtin ? `${t.name}（内置）` : t.name),
      );
    });
    select.value = activeId;
    const cur = templates[activeId];
    hint.textContent = cur?.builtin
      ? "默认模板不可删除"
      : `当前：${cur?.name || ""}`;
  };

  const persist = () => saveTemplates(side, templates);

  const applyActive = () => {
    const t = templates[activeId];
    if (t) onApply({ ...defaults, ...t.params });
  };

  select.addEventListener("change", () => {
    activeId = select.value;
    setActiveId(side, activeId);
    refreshSelect();
    applyActive();
  });

  const btnSave = el("button", {
    class: "btn btn-outline btn-sm",
    type: "button",
    title: "用当前参数覆盖所选模板",
    onclick: () => {
      const t = templates[activeId];
      if (!t) return;
      t.params = { ...getParams() };
      persist();
      toast(`已保存到「${t.name}」`, "success", 1600);
    },
  }, "保存");

  const btnSaveAs = el("button", {
    class: "btn btn-primary btn-sm",
    type: "button",
    onclick: () => askName("另存为人物模板", "", (name) => {
      const id = newId();
      templates[id] = { name, params: { ...getParams() } };
      activeId = id;
      persist();
      setActiveId(side, id);
      refreshSelect();
      toast(`已新建模板「${name}」`, "success", 1600);
    }),
  }, "另存为");

  const btnCopy = el("button", {
    class: "btn btn-ghost btn-sm",
    type: "button",
    title: "复制当前模板为新模板",
    onclick: () => {
      const src = templates[activeId];
      if (!src) return;
      askName("复制人物模板", `${src.name} 副本`, (name) => {
        const id = newId();
        templates[id] = { name, params: { ...src.params } };
        activeId = id;
        persist();
        setActiveId(side, id);
        refreshSelect();
        applyActive();
        toast(`已复制为「${name}」`, "success", 1600);
      });
    },
  }, "复制");

  const btnDelete = el("button", {
    class: "btn btn-ghost btn-sm",
    type: "button",
    title: "删除当前模板（默认模板不可删除）",
    onclick: () => {
      const t = templates[activeId];
      if (!t) return;
      if (t.builtin) {
        toast("默认模板不可删除", "error", 1600);
        return;
      }
      const modal = new Modal({ title: "删除模板", size: "sm" });
      modal.setBody(
        el("p", { class: "mb-2" }, `确定删除人物模板「${t.name}」吗？此操作不可撤销。`),
      );
      modal.setFooter([
        { text: "取消", variant: "btn-ghost", onClick: () => modal.close() },
        {
          text: "删除",
          variant: "btn-danger",
          onClick: () => {
            delete templates[activeId];
            activeId = DEFAULT_TEMPLATE_ID;
            persist();
            setActiveId(side, activeId);
            refreshSelect();
            applyActive();
            modal.close();
            toast("模板已删除", "success", 1600);
          },
        },
      ]);
      modal.show();
    },
  }, "删除");

  refreshSelect();

  return el("div", { class: "dps-tpl-bar" }, [
    el("span", { class: "dps-tpl-label" }, "人物模板"),
    select,
    btnSave,
    btnSaveAs,
    btnCopy,
    btnDelete,
    hint,
  ]);
}
