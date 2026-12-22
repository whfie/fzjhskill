// 秒伤计算页 - 常量与内部映射表
// 公式口径来自腾讯文档「副本-武学伤害计算器-桃桃版」/「计算(隐脉版)」sheet。
// 神兵参数不硬编码表格值，改为按 weaponSpecials 的特性公式结合人物参数动态求值（内部映射）。

/* ==================== 人物参数定义 ==================== */

// 攻击方人物参数（16 项）
// 经脉天赋攻击加成（%）替代表格里硬编码的 ×1.1；原「经脉攻击加成」改名为「经脉属性攻击加成」；
// 内力上限不再直接输入，改由先天根骨派生的有效根骨与「经脉属性内力加成」按弹窗公式计算。
export const ATK_FIELDS = [
  { key: "level", label: "人物等级", def: 3416, step: 1 },
  { key: "innateStr", label: "先天臂力", def: 175, step: 1 },
  { key: "basicQuanJiao", label: "基本拳脚", def: 1100, step: 1 },
  { key: "baseSkillLevel", label: "对应基础武学等级", def: 1100, step: 1 },
  { key: "skillLevel", label: "武学等级", def: 1100, step: 1 },
  { key: "hitBonus", label: "命中增益", def: 0, step: 0.01 },
  { key: "innateCon", label: "先天根骨", def: 35, step: 1 },
  { key: "innateDex", label: "先天身法", def: 75, step: 1 },
  { key: "basicQinggong", label: "基础轻功", def: 1100, step: 1 },
  { key: "atkSpdFactor", label: "攻速系数", def: 105, step: 1 },
  { key: "atkMeridian", label: "攻击隐脉", def: 4255, step: 1 },
  { key: "powerValue", label: "加力值", def: 825, step: 1 },
  { key: "neiliAttr", label: "经脉属性内力加成", def: 0, step: 1 },
  { key: "meridianTalAtk", label: "经脉天赋攻击加成", def: 10, step: 1, unit: "%" },
  { key: "meridianAtk", label: "经脉属性攻击加成", def: 3274, step: 1 },
  { key: "meridianDam", label: "经脉伤害力", def: 450, step: 1 },
];

// 内功等级取 1100：有效根骨 = 先天根骨 + 内功等级 / 20（默认 35 + 55 = 90，与弹窗一致）
export const INNER_SKILL_LEVEL = 1100;

// 防守方人物参数（15 项）
// 经脉天赋/属性防御加成与「平均气血攻击」预设弹窗的防守方配置同名同口径：
// 天赋为百分比（默认 10%），属性为数值（默认 2000，即表格原式 600 + 1400）。
export const DEF_FIELDS = [
  { key: "level", label: "人物等级", def: 3416, step: 1 },
  { key: "innateDex", label: "先天身法", def: 75, step: 1 },
  { key: "basicQinggong", label: "基本轻功", def: 1100, step: 1 },
  { key: "basicParry", label: "基本招架", def: 1100, step: 1 },
  { key: "qinggongLevel", label: "轻功等级", def: 1100, step: 1 },
  { key: "parryLevel", label: "招架等级", def: 1100, step: 1 },
  { key: "parryFactor", label: "招架系数", def: 90, step: 1 },
  { key: "dodgeFactor", label: "闪避系数", def: 85, step: 1 },
  { key: "parryBonus", label: "招架增益", def: 0, step: 0.01 },
  { key: "dodgeBonus", label: "闪避增益", def: 0, step: 0.01 },
  { key: "defFactor", label: "防御系数", def: 95, step: 1 },
  { key: "protect", label: "面板防护力", def: 450, step: 1 },
  { key: "defMeridian", label: "防御隐脉", def: 3000, step: 1 },
  { key: "meridianTalDef", label: "经脉天赋防御加成", def: 10, step: 1, unit: "%" },
  { key: "meridianAttrDef", label: "经脉属性防御加成", def: 2000, step: 1 },
];

// 防守方被遗忘：与平均气血攻击弹窗一致，开启时 防御系数→50、招架等级→0 并禁用输入。
// 只作用于「面板防御力」，招架力/闪避力/实际命中率仍用原始参数。
export const FORGOTTEN_DEF_OVERRIDE = Object.freeze({ defFactor: 50, parryLevel: 0 });

export const ATK_DEFAULTS = Object.freeze(
  Object.fromEntries(ATK_FIELDS.map((f) => [f.key, f.def])),
);
export const DEF_DEFAULTS = Object.freeze(
  Object.fromEntries(DEF_FIELDS.map((f) => [f.key, f.def])),
);

/* ==================== 全局常量 ==================== */

export const GLOBAL_FIELDS = [
  { key: "CN", label: "淬炼次数", def: 300, step: 1 },
  { key: "baseWeaponDamage", label: "武器基础伤害", def: 460, step: 1 },
  { key: "partFactor", label: "常规部位系数", def: 0.8, step: 0.01 },
  { key: "rttMs", label: "网络延迟", def: 60, step: 1, unit: "ms" },
];

// 固定全局常量：锥形硬度（YD1 / wyindu）110、韧性（RD1 / wrendu）135。
// 这两项已从界面移除，也不随模板 / 本地存档变化；weaponSpecials.formula 直接取这里的默认值。
export const FIXED_GLOBALS = Object.freeze({
  hardness: 110,
  toughness: 135,
});

/* ==================== 拳脚特性（五个分支） ==================== */

// 分支 key 与 character.json 的 peculiarityid 首位对应；顺序按界面展示（掌/指/爪/拳/腿）。
export const QUANJIAO_BRANCHES = Object.freeze([
  { key: "zhang", label: "掌", id: "2" },
  { key: "zhi", label: "指", id: "4" },
  { key: "zhua", label: "爪", id: "3" },
  { key: "quan", label: "拳", id: "1" },
  { key: "tui", label: "腿", id: "5" },
]);

// 每个分支：三个槽位特性名 + 三个槽位等级 + 谙技值（公式变量 currjqdamage）。
// 每次调用都返回全新对象，避免多处共享引用。
export function defaultQuanJiaoConfig() {
  return {
    zhang: { s1: "韧苇-谙", l1: 10, s2: "断饴-谙", l2: 10, s3: "劈头盖顶-谙", l3: 10, jq: 539 },
    zhi: { s1: "穿杨-谙", l1: 6, s2: "挑筋-谙", l2: 10, s3: "指贯太阳-谙", l3: 10, jq: 607 },
    zhua: { s1: "鹘落-谙", l1: 6, s2: "虎钩-谙", l2: 10, s3: "虎掌震首-谙", l3: 10, jq: 607 },
    quan: { s1: "石肤-谙", l1: 10, s2: "崩山-谙", l2: 10, s3: "敲山肃魂-谙", l3: 10, jq: 539 },
    tui: { s1: "弓身-谙", l1: 10, s2: "重踢-谙", l2: 6, s3: "舒筋活络-谙", l3: 10, jq: 607 },
  };
}

// 分支名 → skill.wxclassify 的取值；组合值（如 quan,neigong）取第一个有效项。
const WXCLASSIFY_TO_BRANCH = Object.freeze({
  zhang: "zhang", quan: "quan", zhi: "zhi", tui: "tui", zhua: "zhua",
});

export function getQuanJiaoBranchKey(skill) {
  const raw = String(skill?.wxclassify ?? "").toLowerCase();
  for (const part of raw.split(",")) {
    const key = WXCLASSIFY_TO_BRANCH[part.trim()];
    if (key) return key;
  }
  return ""; // wxclassify=0 等无分类武学不享受拳脚特性
}

// 表格「神兵」列里拳脚行显示【主手分支/副手分支】，无分类的一侧显示「无」
export function getQuanJiaoBranchLabel(skill) {
  const key = getQuanJiaoBranchKey(skill);
  return key ? QUANJIAO_BRANCHES.find((b) => b.key === key)?.label || "无" : "无";
}

// 防守方「拳脚特性防御加成」：默认不选；值加到面板防御力（与经脉属性防御加成同为加数）。
export const QUANJIAO_DEF_BONUS_MODES = Object.freeze([
  { value: "", label: "不选" },
  { value: "zhang", label: "掌" },
  { value: "zhang+tui", label: "掌+腿" },
]);

/* ==================== 拳脚主副手 ==================== */
// 在线文档「计算」sheet 的「拳脚隐脉拆分版」总计行：
//   O40 = (O主 + O副) × 0.8   每次攻击气血伤害
//   Q40 = (Q主 + Q副) × 0.6   每次攻击气血上限伤害
// 总计行 R40 = (O40 + Q40) × ($T$10 + 0.1)：$T$10 为主副手破防加算，
// 0.1 是拳脚「左右互搏」伤害加成。两者与「提升自身气血攻击能力」同属一个乘区，
// 本页已按此口径实现（QUANJIAO_COMBO_BONUS），只有隐脉是独立乘区。
export const OFFHAND_DAMAGE_FACTOR = 0.8;
export const OFFHAND_QIMAX_FACTOR = 0.6;

// 左右互搏伤害加成：固定 +0.1，不乘覆盖率，只作用于拳脚行，与降防/自身气血攻击加算
export const QUANJIAO_COMBO_BONUS = 0.1;


// 默认副手：昆仑掌（默认可见、8 条招式、无互备）
export const DEFAULT_OFFHAND = "kunlunzhang";

// offhand 放在全局常量区：与淬炼次数等一样不随人物模板变化
export const GLOBAL_DEFAULTS = Object.freeze({
  ...Object.fromEntries(GLOBAL_FIELDS.map((f) => [f.key, f.def])),
  offhand: DEFAULT_OFFHAND,
  // 神兵重量覆盖：空对象表示全部用 WEIGHT 预设
  weights: {},
  // 五个分支的拳脚特性配置（嵌套对象，normalizeGlobals 会做逐分支合并）
  quanjiao: defaultQuanJiaoConfig(),
  // 防守方拳脚特性防御加成：默认不选
  qjDefBonus: "",
});

// 一帧 = 33.333 ms；RTT 帧数 = CEILING(网络延迟 / 33.333, 1)
export const FRAME_MS = 33.333;

// 特殊部位系数（按武学 id 匹配，覆盖常规值）
export const PART_FACTOR = Object.freeze({
  通用: 0.8,
  tanzhishentong: 0.86,
  xiaolifeidao: 0.95,
  qinnashou: 0.8,
  lanhuafuxueshou: 0.86,
  heqidao: 0.8,
  yunlongshou: 0.8833333333333333,
});

/* ==================== 过滤规则 ==================== */

export const NEED_DELETE_ID = Object.freeze([
  "lanyeshenzhang",
  "duzhuojianfa1",
  "qingdianzilei1",
  "tianmozhi1",
  "mingyugong",
  "yitianjianfa1",
  "weijinxinfa",
  "bawangqiangfa",
  "baiyuanjianfa1",
  "wuqituifa",
  "taixuangong2",
  "luoyuejianfa1",
  "riyuelun1",
  "jiangwangguibu",
  "chunfengkuaiyidaofa1",
  // taiquan2 属「重光教」，按确认从永久黑名单移除，改由「显示NPC武学」开关控制
  "shedaoqigong",
]);

export const NEED_DELETE_FAMILY = Object.freeze([
  "军队",
  "动物",
  "基本",
  "嵩山",
  "恒山",
  "泰山",
  "白云庵",
  "红花会",
  "青城",
  "飞天御剑流",
]);

// NPC 武学开关：默认关闭，开启时额外展示
export const NPC_FAMILIES = Object.freeze(["重光教", "关外胡家"]);
export const NPC_IDS = Object.freeze([
  "lunhuijianfa2",
  "weituochu",
  "zhoutiangong",
]);

// 一刀流（weapontype=0）沿用参考工程的 10 种神兵补丁
export const YIDAOLIU_WEAPONS = Object.freeze([
  "jianfa1", "jianfa2", "jianfa3", "jianfa4", "jianfa5",
  "daofa1", "daofa2", "daofa3", "daofa4", "daofa5",
]);

/* ==================== 副手拳脚选项 ==================== */

// 拳脚判定：与「武学技能查询」页「武学类型」筛选里的「拳脚」完全一致。
// FilterPanel.matchesFilters 的 methodsMatch 把 skill.methods 按逗号拆开匹配，
// getUniqueValues 生成筛选项后由 getMethodName(1) 显示为「拳脚」。
// 不再用 weapontype（那是 SkillCard 里的「装备」字段，内功/轻功/招架也常为空）。
export const QUANJIAO_METHOD_ID = "1";
export function isQuanJiaoSkill(skill) {
  if (skill?.methods == null || skill.methods === "") return false;
  return String(skill.methods)
    .split(",")
    .some((item) => item.trim() === QUANJIAO_METHOD_ID);
}

// 「有招式」= 存在 skillAuto 招式，且前摇 + 后摇之和 > 0（能参与出手帧数计算）
export function hasUsableMoves(id, skillAutoData) {
  const moves = Object.values(skillAutoData?.[id] || {});
  if (!moves.length) return false;
  return moves.reduce(
    (sum, m) => sum + (Number(m.preDuration) || 0) + (Number(m.aftDuration) || 0),
    0,
  ) > 0;
}

/**
 * 副手下拉框选项：默认取「当前可见 + 拳脚（methods 含 1）+ 有招式」的武学
 * （默认 179 个，打开「显示NPC武学」后为 186 个）。不提供「无副手」选项。
 * keepId（当前选中值）即使在可见范围外也保底保留，避免切换 NPC 开关时选项丢失。
 */
export function getOffhandOptions(skillData, skillAutoData, showNpc = false, keepId = "") {
  const skills = skillData?.skills || {};
  const isVisible = (id, skill) => {
    if (NEED_DELETE_ID.includes(id)) return false;
    const family = skill.familyList || "";
    if (NEED_DELETE_FAMILY.includes(family)) return false;
    const isNpc = NPC_FAMILIES.includes(family) || NPC_IDS.includes(id);
    return !isNpc || showNpc;
  };
  const ids = Object.entries(skills)
    .filter(([id, s]) => isQuanJiaoSkill(s) && hasUsableMoves(id, skillAutoData) && isVisible(id, s))
    .map(([id]) => id);
  if (keepId && skills[keepId] && !ids.includes(keepId)) ids.push(keepId);
  return ids
    .map((id) => {
      const s = skills[id];
      const name = s.name || id;
      const family = s.familyList || "";
      return { value: id, name, family, label: `${name}（${family || "—"}）` };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "zh"));
}

/* ==================== 按神兵的基础武器伤害 ==================== */

/**
 * 通用武器基础伤害取全局常量 baseWeaponDamage（默认 460）。
 * 少数神兵本身无法达到 460，按确认值单独覆盖：
 *  - 九节鞭 / 杆子鞭：410（表格 O3=380 不是特性影响，按确认改为 410）
 *  - 长枪：420（表格 P3 公式 =420+捅刺，确认基础 420）
 * 该值同时作为特性公式里 wdamage / dam 变量的取值，并参与 P 列。
 */
export const WEAPON_BASE_DAMAGE = Object.freeze({
  九节鞭: 410,
  杆子鞭: 410,
  长枪: 420,
});

export function getWeaponBaseDamage(weapon, globals) {
  const override = WEAPON_BASE_DAMAGE[weapon];
  return override != null ? override : globals.baseWeaponDamage;
}

/**
 * 拳脚没有「神兵伤害力」这个属性，与神兵行的伤害力口径不同：
 *  - 在线文档「计算」sheet 参数区 Q3 = 460，标签「拳脚伤害」；N37 面板伤害 = 加力值×加力伤害系数/80 + $Q$3 + $M$3。
 *    所以拳脚的面板伤害力里这一项固定加 460，不随全局「武器基础伤害」变化。
 *  - 同 sheet 的 Q37 气血上限伤害只含 (招均伤害 + 面板伤害 − 防护×0.3)，没有额外神兵伤害项；
 *    所以气血上限伤害公式里引用的「神兵伤害力」取 0。
 * 有神兵的行两处都取该神兵的 spec.weaponDamage（按「P 列随神兵伤害变化」口径）。
 */
export const QUANJIAO_BASE_DAMAGE = 460;
export const NO_WEAPON_DAMAGE = 0;

/* ==================== 神兵重量与重量加速 ==================== */

export const WEIGHT = Object.freeze({
  长剑: 21, 短剑: 15, 软剑: 15, 重剑: 21, 刺剑: 15,
  长刀: 21, 短刀: 15, 弯刀: 20, 大环刀: 45, 双刃斧: 22,
  长棍: 46, 长枪: 45, 三节棍: 21, 狼牙棒: 60, 战戟: 46,
  长鞭: 20, 软鞭: 12, 九节鞭: 21, 杆子鞭: 21, 链枷: 45,
  锥形暗器: 15, 圆形暗器: 15, 针形暗器: 15,
  双环: 21, 对剑: 21, 双钩: 21,
  古琴: 21, 笛子: 21,
});

// 暗器与拳脚不加速也不减速
export const NO_WEIGHT_SPEED = Object.freeze([
  "锥形暗器", "圆形暗器", "针形暗器",
  "拳脚", "指爪", "掌腿", "无",
]);

/**
 * 6 档重量加速。返回 { rate, tier }，rate 即「重量加速」列显示的数值。
 * 有效臂力 = 先天臂力 + 后天臂力 / 2（表格 F3 = G15 + G16/20）
 */
export function weightSpeedRate(effectiveArmStrength, weight) {
  const w = weight || 9999;
  const a = effectiveArmStrength;
  if (a > 10 * w) return { rate: 0.2, tier: "有效臂力 > 10×重量" };
  if (a > 5 * w) return { rate: 0, tier: "5×重量 < 有效臂力 ≤ 10×重量" };
  if (a > 2 * w) return { rate: -0.05, tier: "2×重量 < 有效臂力 ≤ 5×重量" };
  if (a > w) return { rate: -0.1, tier: "重量 < 有效臂力 ≤ 2×重量" };
  if (a > w / 2) return { rate: -0.15, tier: "重量/2 < 有效臂力 ≤ 重量" };
  return { rate: -0.2, tier: "有效臂力 ≤ 重量/2" };
}

/* ==================== 神兵特性内部映射 ==================== */

// conditiontype=0 的数值型特性：结果落到哪一列
// DAMAGE -> 面板伤害 N；ATK -> 面板攻击 M；HIT -> 命中力 S；其余不影响本页输出
export const PASSIVE_RESULT_SLOT = Object.freeze({
  DAMAGE: "weaponDamage",
  ATK: "addPanelAtk",
  HIT: "addHit",
});

// conditiontype≠0 时，按 specialnumber 归类
// 伤害类：附伤（Q 列）= 触发概率 × |效果值|
export const DAMAGE_EFFECT_CODES = Object.freeze([
  "EW2", "EW3", "EW4", "EWS1",
  "CXLX1", "CXLX2", "CXLX3", "CXLX4",
  "DJINSB", "MJIN3", "RJIN2",
]);

// 持续类伤害（软剑流血 CXLX*、拳脚特性流血 ff_CXLX2_*）：arg1=qi、目标=目标、duration>0。
// 按确认这类伤害不吃最终伤害乘区、隐脉等任何伤害加成，单独加在总伤之外。
export function isDotDamageEffect(eff) {
  return String(eff?.arg1) === "qi" && String(eff?.target) === "目标" && numSafe(eff?.duration) > 0;
}
const numSafe = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// 增加自身攻速：叠加到重量档位上（表格 R10 / O10 / P10）
export const SELF_SPEED_CODES = Object.freeze(["GSSSB", "GSSSB2"]);

// 折算加攻：arg1 为 defRateFactor 且 arg2 < 0 的「降目标防御」类特性，
// 把减益幅度按「幅度 × 泊松覆盖率」折算为最终伤害乘区的正项。
// 同一乘区还包含：拳脚「提升自身气血攻击能力」（qiAtkFactor，目标=自己，正值）、
// 拳脚固定 +0.1 左右互搏伤害加成。所有来源按覆盖率折算后「加算」，不是连乘/取最大。
// 只有实战隐脉是独立乘区，且只作用于气血伤害与上限伤害，不影响附伤与持续伤害。
// 按确认：降防直接作用于最终伤害，不减面板防御力；主表只算一次，对比弹窗不重复叠加。
// atkSpeedFactor（降目标攻速，如双刃斧「斧风」/短刀「挑筋」）在表格里体现在体力恢复速度
// 的加速档位（第 10 行 L10 = 基础×1.2），表格 Q 列没有乘数，因此不再计入伤害乘数。
export const FINAL_ATK_ARG1 = Object.freeze(["defRateFactor"]);

// 对比时不计算的减益/控制
export const IGNORED_DEBUFF_CODES = Object.freeze([
  "JMSB", // 截脉：不影响输出
  "DXSB", // 定身：不计算
]);

// 对比时减益按 Effect.arg1 映射到「作用于对方」的参数通道
// kind: def=降对方防御(提升自身输出) / atk=降对方攻击 / spd=降对方攻速 /
//       hit=降对方命中 / parry=降对方招架(提升自身命中) / dodge=降对方闪避(提升自身命中) /
//       stun=晕迷(体力清空模型)
export const DEBUFF_ARG1_MAP = Object.freeze({
  qiAtkFactor: { kind: "atk", label: "降目标攻击" },
  atkSpeedFactor: { kind: "spd", label: "降目标攻速" },
  hitRateFactor: { kind: "hit", label: "降目标命中" },
  parryRateFactor: { kind: "parry", label: "降目标招架" },
  dodgeRateFactor: { kind: "dodge", label: "降目标闪避" },
  defRateFactor: { kind: "def", label: "降目标防御" },
});

// 晕迷 / 控制类（无 arg1 数值，走体力清空等效模型）
export const STUN_CODES = Object.freeze({ YMSB: 1 }); // 默认持续秒数，实际取 Effect.duration

// 体力上限：与「R 每100体力攻击总伤害」同源。出手消耗 L 后体力回到 100-L，
// 再匀速回体到 100，故任意时刻体力 = (100-L) + [0,L] 上的均匀波动。
export const TILI_MAX = 100;

/* ==================== 表格结果列 ==================== */

export const RESULT_COLUMNS = Object.freeze([
  { key: "panelAtk", label: "面板攻击力", type: "num", digits: 0 },
  { key: "panelDam", label: "面板伤害力", type: "num", digits: 0 },
  { key: "qiDamage", label: "气血伤害", type: "num", digits: 0 },
  { key: "qiMaxDamage", label: "上限伤害", type: "num", digits: 0 },
  { key: "totalDamage", label: "单次总伤", type: "num", digits: 0 },
  { key: "per100", label: "满体总伤", type: "num", digits: 0 },
  { key: "hitRate", label: "命中率", type: "pct", digits: 2 },
  { key: "dps", label: "秒伤", type: "num", digits: 0, accent: true },
  // 伤害属性：取自 skill.autoZhaoAtkDamageClass，与「武学查询」页的展示口径一致
  { key: "damageAttr", label: "伤害属性", type: "text" },
  { key: "name", label: "武学名称", type: "text" },
  { key: "family", label: "门派", type: "text" },
  { key: "weapon", label: "神兵", type: "text" },
  // 重量加速：值域是 -0.05 / 0 / 0.2 这类比例，显示为带符号的整数百分比（+20% / -5%）
  // 字段 key 沿用 expectSpeed（排序状态持久化依赖它），仅展示名改为「重量加速」。
  { key: "expectSpeed", label: "重量加速", type: "signedPct", digits: 0 },
  { key: "restore", label: "回气速度", type: "num", digits: 0 },
  // 单次帧数：数值 = 原帧数 + RTT 帧数；有延迟时显示「10（+2）」，RTT=0 时只显示「8」
  { key: "frames", label: "单次帧数", type: "framesRtt" },
  { key: "neiliSpeed", label: "耗内速度", type: "num", digits: 0 },
  { key: "dps30", label: "秒伤（30帧）", type: "num", digits: 0 },
]);

// 主结果表与复制内容的展示顺序；「对比选中」弹窗仍沿用 RESULT_COLUMNS 的原始顺序
export const RESULT_TABLE_COLUMN_KEYS = Object.freeze([
  "name",
  "family",
  "dps",
  "weapon",
  "expectSpeed",
  "damageAttr",
  "restore",
  "frames",
  "neiliSpeed",
  "dps30",
  "panelAtk",
  "panelDam",
  "qiDamage",
  "qiMaxDamage",
  "totalDamage",
  "per100",
  "hitRate",
]);

/* ==================== 神兵显示档位 ==================== */
// best = 每武学只取秒伤第 1 名；top2 = 第 1、2 名（最优 + 次优）；all = 全部神兵
export const WEAPON_VIEW_MODES = Object.freeze([
  { value: "best", label: "显示最优神兵", summary: "每武学仅最优神兵" },
  { value: "top2", label: "显示次优神兵", summary: "每武学最优与次优神兵" },
  { value: "all", label: "显示全部神兵", summary: "全部神兵" },
]);

/* ==================== localStorage ==================== */

export const STORAGE_KEYS = Object.freeze({
  atkTemplates: "dps_atk_templates_v1",
  defTemplates: "dps_def_templates_v1",
  atkActive: "dps_atk_active_v1",
  defActive: "dps_def_active_v1",
  globals: "dps_globals_v1",
  options: "dps_options_v1",
});

export const DEFAULT_TEMPLATE_ID = "__default__";
export const DEFAULT_TEMPLATE_NAME = "默认模板";
