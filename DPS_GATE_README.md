# 秒伤计算页：临时隐藏 + 口令门禁（待验证通过后移除）

当前状态：`dps.html` 已从菜单隐藏，直接访问需要输入口令。验证全部通过后按下面步骤恢复。

> 口令明文保存在 `src/core/dpsGate.js` 顶部常量，本文件不记录。

## 移除清单

1. **`src/components/Header.js`**
   - 在 `NAV_ITEMS` 里恢复这一项（原来在 `pvp` 后面）：
     ```js
     { id: "dps", label: "秒伤计算", short: "秒伤", href: "dps.html" },
     ```
   - 同时删掉那两行临时注释。

2. **`src/pages/dps.js`**
   - 删掉两行导入：
     ```js
     import { showDpsGate } from "../components/DpsGate.js";
     import { isDpsUnlocked } from "../core/dpsGate.js";
     ```
   - 把 `init()` 恢复成原来的样子（只调用 `initDpsPage()` 的内容），删掉 `showDpsGate(...)` 分支；
     可以直接把 `async function initDpsPage()` 改回 `async function init()`，并删除外层的 `init()` 包装。

3. **删除门禁文件**
   - `src/core/dpsGate.js`
   - `src/components/DpsGate.js`
   - 本文件 `DPS_GATE_README.md`

4. **`src/styles/dps.css`**
   - 删除文件顶部 `/* ===== 秒伤计算页：口令门禁 ===== */` 到 `/* ===== 秒伤计算页 ===== */` 之间的整段样式。

5. **清理本机解锁标记**（可选，仅影响已验证过的浏览器）
   - 浏览器控制台执行：`localStorage.removeItem('dps_access_v1')`

6. 重新执行 `npm run build`。

## 相关文件里的检索标记

所有临时改动都带 `@TEMP-DPS-GATE` 注释，可用全局搜索一次性定位。
