// @TEMP-DPS-GATE 临时口令门禁，验证通过后整个文件删除，详见 DPS_GATE_README.md
// 秒伤计算页访问口令（纯前端门禁，只能挡普通访问，无法防止查看源码绕过）
// 需要改密码时只改这里； unlocked 标记永久保存在 localStorage。
const DPS_PASSWORD = "shanchahana";
const STORAGE_KEY = "dps_access_v1";

export function isDpsUnlocked() {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function unlockDps(password) {
  if (String(password ?? "") !== DPS_PASSWORD) return false;
  try {
    localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // 存储不可用时仍允许本次访问
  }
  return true;
}

export function lockDps() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* 忽略 */
  }
}
