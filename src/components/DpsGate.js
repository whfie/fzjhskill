// @TEMP-DPS-GATE 临时口令门禁，验证通过后整个文件删除，详见 DPS_GATE_README.md
// 秒伤计算页口令门禁：验证通过前不构建页面、不加载数据
import { el, clearChildren } from "../utils/dom.js";
import { unlockDps } from "../core/dpsGate.js";

export function showDpsGate(onSuccess) {
  const app = document.getElementById("app");
  if (!app) return;
  clearChildren(app);

  const input = el("input", {
    type: "password",
    id: "dps-gate-password",
    class: "dps-gate-input",
    placeholder: "请输入访问口令",
    autocomplete: "current-password",
    maxlength: "64",
  });
  const error = el("div", { class: "dps-gate-error hidden" }, "口令不正确，请重试");
  const submit = () => {
    if (unlockDps(input.value)) {
      clearChildren(app);
      onSuccess();
      return;
    }
    error.classList.remove("hidden");
    input.select();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  });
  input.addEventListener("input", () => error.classList.add("hidden"));

  const card = el("div", { class: "dps-gate-card" }, [
    el("div", { class: "dps-gate-tag" }, "隐藏页面"),
    el("h1", { class: "dps-gate-title" }, "秒伤计算"),
    el("p", { class: "dps-gate-desc" }, "该页面需要访问口令，验证通过后会记住本机。"),
    el("div", { class: "dps-gate-row" }, [
      input,
      el("button", { class: "btn btn-primary", type: "button", onclick: submit }, "进入"),
    ]),
    error,
  ]);
  app.appendChild(el("div", { class: "dps-gate" }, [card]));
  input.focus();
}
