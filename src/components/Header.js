// 顶部导航组件 - 含主题切换 + 清缓存刷新
import { el } from "../utils/dom.js";
import { initTheme, getTheme, setTheme } from "../core/themeManager.js";
import { clearCacheAndRefresh, getDataVersion } from "../core/dataLoader.js";
import { Modal } from "./Modal.js";
import { toast } from "./Toast.js";

const THEME_OPTIONS = [
  { id: "sujian", label: "素笺", short: "素", name: "素笺清录" },
  { id: "moyun", label: "墨韵", short: "墨", name: "墨韵武侠" },
  { id: "jiandu", label: "简牍", short: "简", name: "简牍古卷" },
];

const NAV_ITEMS = [
  { id: "wuxue", label: "武学查询", short: "武学", href: "index.html" },
  { id: "yinmai", label: "隐脉查询", short: "隐脉", href: "yinmai.html" },
  { id: "shenbing", label: "神兵特性", short: "神兵", href: "shenbing.html" },
  { id: "quanjiao", label: "拳脚特性", short: "拳脚", href: "quanjiao.html" },
  { id: "equipment", label: "装备查询", short: "装备", href: "equipment.html" },
  { id: "pvp", label: "攻速计算", short: "攻速", href: "pvp.html" },
  // @TEMP-DPS-GATE 临时隐藏：验证通过后恢复 dps 菜单项，详见 DPS_GATE_README.md
];

function buildNavLink(item, currentPage, className) {
  return el(
    "a",
    {
      class: `${className} ${currentPage === item.id ? "active" : ""}`,
      href: item.href,
      "data-short": item.short,
    },
    item.label,
  );
}

export async function initHeader(currentPage = "") {
  initTheme();
  const version = await getDataVersion().catch(() => "");

  const menuPanel = el(
    "div",
    { class: "header-menu-panel", id: "headerMenuPanel" },
    el(
      "div",
      { class: "header-menu-links" },
      NAV_ITEMS.map((item) => buildNavLink(item, currentPage, "header-menu-link")),
    ),
  );

  const menuButton = el("button", {
    class: "icon-btn header-menu-btn",
    type: "button",
    title: "页面菜单",
    "aria-label": "打开页面菜单",
    "aria-expanded": "false",
    "aria-controls": "headerMenuPanel",
    html: "&#9776;",
  });

  const setMenuOpen = (open) => {
    menuPanel.classList.toggle("open", open);
    menuButton.setAttribute("aria-expanded", String(open));
    menuButton.setAttribute("aria-label", open ? "关闭页面菜单" : "打开页面菜单");
  };

  menuButton.addEventListener("click", (event) => {
    event.stopPropagation();
    setMenuOpen(!menuPanel.classList.contains("open"));
  });
  menuPanel.addEventListener("click", (event) => event.stopPropagation());
  document.addEventListener("click", () => setMenuOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setMenuOpen(false);
  });

  const header = el("header", { class: "app-header" }, [
    el("nav", { class: "header-nav" }, [
      NAV_ITEMS.map((item) => buildNavLink(item, currentPage, "nav-link")),
    ]),
    el(
      "span",
      { class: "header-mobile-title" },
      NAV_ITEMS.find((item) => item.id === currentPage)?.label || "放置江湖",
    ),
    el("div", { class: "header-actions" }, [
      buildThemeSwitcher(),
      el("button", {
        class: "icon-btn",
        title: "清缓存并刷新",
        onclick: () => showClearCacheModal(),
        html: "&#8635;",
      }),
      ...(version
        ? [el("span", { class: "data-date hidden", id: "dataDate" }, version)]
        : []),
    ]),
    menuButton,
    menuPanel,
  ]);

  document.body.insertBefore(header, document.body.firstChild);
}

function buildThemeSwitcher() {
  const current = getTheme();
  const switcher = el("div", { class: "theme-switcher" });
  THEME_OPTIONS.forEach((opt) => {
    const btn = el(
      "button",
      {
        class: `theme-btn ${current === opt.id ? "active" : ""}`,
        title: opt.name,
        "data-short": opt.short,
        onclick: () => {
          setTheme(opt.id);
          switcher
            .querySelectorAll(".theme-btn")
            .forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          toast(`已切换至「${opt.name}」`, "success", 1500);
        },
      },
      el("span", {}, opt.label),
    );
    switcher.appendChild(btn);
  });
  return switcher;
}

function showClearCacheModal() {
  const modal = new Modal({
    title: "清缓存并刷新",
    closable: true,
    size: "sm",
  });

  const body = el("div", {}, [
    el("p", { class: "mb-2" }, "将重新下载全部数据，成功后自动刷新页面。"),
    el(
      "p",
      { class: "text-muted text-sm" },
      "请耐心等待数据导入，请勿关闭页面。",
    ),
    el("div", { class: "progress-bar-wrap hidden", id: "refreshProgress" }, [
      el(
        "div",
        { class: "progress-bar", style: { width: "0%" }, id: "refreshBar" },
        "0%",
      ),
    ]),
    el("div", {
      class: "text-muted text-sm text-center mt-2 hidden",
      id: "refreshStatus",
    }),
  ]);

  modal.setBody(body);
  modal.setFooter([
    { text: "取消", variant: "btn-ghost", onClick: () => modal.close() },
    {
      text: "清缓存并刷新",
      variant: "btn-primary",
      onClick: async () => {
        const bar = document.getElementById("refreshBar");
        const wrap = document.getElementById("refreshProgress");
        const status = document.getElementById("refreshStatus");
        wrap.classList.remove("hidden");
        status.classList.remove("hidden");
        status.textContent = "正在清理缓存并下载数据...";
        bar.style.width = "50%";
        bar.textContent = "50%";
        try {
          await clearCacheAndRefresh();
        } catch (e) {
          status.textContent = `刷新失败：${e.message}`;
          toast("刷新失败，请重试", "error");
        }
      },
    },
  ]);
  modal.show();
}
