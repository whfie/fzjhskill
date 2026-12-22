// 武学详情弹窗 - 拆分为独立弹窗：基础属性 / 单个主动技能 / 被动技能表格
import { el } from "../utils/dom.js";
import { Modal } from "./Modal.js";
import {
  getMethodCN,
  getEffectTypeName,
  getAtkDamageClassName,
} from "../data/mappings.js";
import {
  collectConditions,
  getBookLearnText,
} from "../data/conditionParser.js";
import { showEffectDetail } from "./EffectDetailModal.js";
import { parseEffects } from "../utils/format.js";
import { toast } from "./Toast.js";

// ===== 悟性缓存（熟练度要求计算用） =====
const K_WUXING = "wuxing"; // 悟性全局缓存
const DEFAULT_WUXING = 115;

function getWuxing() {
  const v = parseInt(localStorage.getItem(K_WUXING), 10);
  return isNaN(v) || v <= 0 ? DEFAULT_WUXING : v;
}
function setWuxing(v) {
  const n = parseInt(v, 10);
  if (isNaN(n) || n <= 0) return false;
  localStorage.setItem(K_WUXING, String(n));
  return true;
}

// 熟练度要求 = 3000 × 重数³ / 悟性加成后的转化率
// 悟性加成后的转化率 = 潜能效率 × (200 + 悟性) / 200
function calcProficiencyReq(level, potEfficiency, wuxing) {
  const pe = parseFloat(potEfficiency);
  if (!isFinite(pe) || pe <= 0) return null;
  const rate = (pe * (200 + wuxing)) / 200;
  if (rate <= 0) return null;
  return Math.round((3000 * Math.pow(level, 3)) / rate);
}

// 刷新容器内所有熟练度要求展示
function refreshProficiencyReqs(container, potEfficiency, wuxing) {
  if (!container) return;
  container.querySelectorAll(".proficiency-req").forEach((node) => {
    const level = parseInt(node.dataset.level, 10);
    if (isNaN(level)) return;
    const req = calcProficiencyReq(level, potEfficiency, wuxing);
    if (req == null) {
      node.style.display = "none";
      return;
    }
    node.style.display = "";
    const valEl = node.querySelector(".prof-req-val");
    if (valEl) valEl.textContent = req.toLocaleString();
  });
  container.querySelectorAll(".prof-req-wuxing").forEach((node) => {
    node.textContent = String(wuxing);
  });
}

// 悟性输入弹窗
function showWuxingInputModal(currentWuxing, onSave) {
  const modal = new Modal({ title: "修改悟性", size: "sm" });
  const body = modal.getBody();
  const input = el("input", {
    type: "number",
    class: "wuxing-input",
    value: String(currentWuxing),
    min: "1",
  });
  body.appendChild(
    el("div", { class: "wuxing-input-wrap" }, [
      el("p", { class: "wuxing-input-hint" }, [
        "悟性影响熟练度要求的转化率，修改后将保存到缓存。",
      ]),
      el("div", { class: "calc-field" }, [
        el("label", {}, "悟性"),
        input,
      ]),
    ]),
  );
  modal.setFooter([
    { text: "取消", variant: "btn-outline", onClick: () => modal.close() },
    {
      text: "保存",
      variant: "btn-primary",
      onClick: () => {
        const v = parseInt(input.value, 10);
        if (isNaN(v) || v <= 0) {
          toast("请输入有效的悟性数值", "warning", 1500);
          return;
        }
        if (onSave) onSave(v);
        modal.close();
      },
    },
  ]);
  modal.show();
  input.focus();
  input.select();
}

// 查找关联的主动技能
export function findActiveSkills(skillId, activeSkillData) {
  if (!activeSkillData?.skillRelation) return [];
  const groups = [];
  // 优先使用预构建的反向索引（O(1) 查表），否则回退到全量遍历
  const index = activeSkillData._skillRelationIndex;
  const matchingEntries = index
    ? (index.get(skillId) || []).map((id) => [
        id,
        activeSkillData.skillRelation[id],
      ])
    : Object.entries(activeSkillData.skillRelation).filter(
        ([, r]) => r.skillId === skillId,
      );
  for (const [activeSkillId, relation] of matchingEntries) {
    const baseSkillId = relation.id;
    const baseSkill = activeSkillData.ActiveZhao[baseSkillId];
    if (!baseSkill) continue;
    const skills = [];
    for (let i = 1; i <= 10; i++) {
      const currentId = i === 1 ? baseSkillId : `${baseSkillId}${i}`;
      if (activeSkillData.ActiveZhao[currentId]) {
        skills.push({
          id: currentId,
          level: i,
          data: activeSkillData.ActiveZhao[currentId],
        });
      }
    }
    groups.push({
      activeId: baseSkillId,
      baseActive: baseSkill,
      allActives: skills,
    });
  }
  return groups;
}

// 解析效果定义，获取名称 / 效果类型 / 伤害类型（无 name 时回退 type，仍无则回退原始 ID）
function resolveEffectMeta(effectId, activeSkillData) {
  const def = activeSkillData?.Effect?.[effectId];
  if (!def) return { name: effectId };
  return {
    name: def.name || def.type || effectId,
    effectTypeName: getEffectTypeName(def.effectType),
    damageTypeName: def.activeZhaoAtkDamageClass
      ? getAtkDamageClassName(def.activeZhaoAtkDamageClass)
      : null,
  };
}

// 指标胶囊：各重指标条与效果条目共用
function createMetricChip(label, value) {
  return el("span", { class: "metric-chip" }, [
    el("span", { class: "metric-chip-label" }, label),
    el("span", { class: "metric-chip-value" }, value),
  ]);
}

// 生效概率：truerate 存在时展示；truerate 为 "z3" 时取效果参数第 4 个数字（z3）
function resolveEffectProbability(effectDef, zValues) {
  if (!effectDef || !("truerate" in effectDef)) return null;
  const raw = effectDef.truerate;
  let value = null;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string") {
    const text = raw.trim();
    if (text === "z3") value = parseFloat(zValues[2]);
    else if (text !== "" && Number.isFinite(Number(text))) value = Number(text);
  }
  if (value == null || !Number.isFinite(value)) return null;
  return `${Number(value.toFixed(2))}%`;
}

// 单个效果行：名称（可点击查看详情）+ 效果类型 + 伤害类型 + 系数 / 持续时间 / 概率
function createEffectItem(effect, activeSkillData, cost) {
  const meta = resolveEffectMeta(effect.id, activeSkillData);
  const zValues = (effect.z || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  const metrics = [];
  if (zValues[0] !== undefined)
    metrics.push(createMetricChip("系数", zValues[0]));
  if (zValues[1] !== undefined)
    metrics.push(createMetricChip("持续时间", zValues[1]));
  const probability = resolveEffectProbability(
    activeSkillData?.Effect?.[effect.id],
    zValues,
  );
  if (probability !== null) {
    metrics.push(createMetricChip("概率", probability));
  }

  const dataset = { effectId: effect.id };
  if (effect.z) dataset.z = effect.z;
  if (cost !== undefined) dataset.cost = String(cost);
  const nameEl = el(
    "span",
    {
      class: "effect-link effect-item-name",
      title: "点击查看效果详情",
      dataset,
    },
    meta.name,
  );

  // 指标胶囊紧跟名称，类型徽章排在后面
  const mainChildren = [nameEl, ...metrics];
  if (meta.effectTypeName !== undefined) {
    mainChildren.push(
      el("span", { class: "badge badge-effect-type" }, meta.effectTypeName),
    );
  }
  if (meta.damageTypeName) {
    mainChildren.push(
      el("span", { class: "badge badge-damage-type" }, meta.damageTypeName),
    );
  }

  return el("div", { class: "effect-item" }, [
    el("div", { class: "effect-item-main" }, mainChildren),
  ]);
}

// 生成效果原始数据节点（保留旧版 {"ID",z1,z2,z3} 展示及 ID 点击交互）
function createEffectRawNodes(effectStrings, cost) {
  const nodes = [];
  (effectStrings || []).forEach((effectStr, strIdx) => {
    if (!effectStr) return;
    if (strIdx > 0 && nodes.length > 0) {
      nodes.push(document.createTextNode(" "));
    }
    parseEffects(effectStr).forEach((eff, effIdx) => {
      if (effIdx > 0) nodes.push(document.createTextNode(";"));
      nodes.push(document.createTextNode("{"));
      const dataset = { effectId: eff.id };
      if (eff.z !== undefined) dataset.z = eff.z;
      if (cost !== undefined) dataset.cost = String(cost);
      nodes.push(
        el(
          "span",
          {
            class: "effect-link",
            dataset,
          },
          `"${eff.id}"`,
        ),
      );
      nodes.push(
        document.createTextNode(`${eff.z ? "," + eff.z : ""}}`),
      );
    });
  });
  return nodes;
}

// 效果区块：标题 + 原始数据展开 + 每项效果单独一行
function createEffectBlock(
  label,
  effects,
  activeSkillData,
  cost,
  rawStrings = [],
) {
  if (!effects.length) return null;
  const blockEl = el("div", { class: "effect-block" });
  const rawNodes = createEffectRawNodes(rawStrings, cost);
  const titleRow = el("div", { class: "effect-block-head" }, [
    el("div", { class: "effect-block-title" }, label),
  ]);
  if (rawNodes.length > 0) {
    const rawBtn = el(
      "button",
      { class: "expand-base-btn effect-raw-toggle" },
      "原始数据 ▾",
    );
    const rawPre = document.createElement("pre");
    rawPre.className = "base-data-pre effect-raw-pre";
    rawPre.style.display = "none";
    rawPre.append(...rawNodes);
    rawBtn.addEventListener("click", () => {
      const expanded = rawBtn.dataset.expanded === "true";
      rawPre.style.display = expanded ? "none" : "block";
      rawBtn.dataset.expanded = String(!expanded);
      rawBtn.textContent = expanded ? "原始数据 ▾" : "原始数据 ▴";
    });
    titleRow.appendChild(rawBtn);
    blockEl.appendChild(titleRow);
    blockEl.appendChild(rawPre);
  } else {
    blockEl.appendChild(titleRow);
  }
  blockEl.appendChild(
    el(
      "div",
      { class: "effect-list" },
      effects.map((eff) => createEffectItem(eff, activeSkillData, cost)),
    ),
  );
  return blockEl;
}

// 查找入场效果字符串
function getEnterEffectStrings(activeSkillData, activeLevelId) {
  if (!activeSkillData?.enterEffect) return [];
  const list = [];
  for (const [key, entry] of Object.entries(activeSkillData.enterEffect)) {
    if (
      (entry.id === activeLevelId || key === activeLevelId) &&
      entry.effectId
    ) {
      list.push(entry.effectId);
    }
  }
  return list;
}

// 查找被动效果字符串
function getPassiveEffectStrings(activeSkillData, activeLevelId) {
  if (!activeSkillData?.passiveEffect) return [];
  const list = [];
  for (const [key, entry] of Object.entries(activeSkillData.passiveEffect)) {
    if (
      (entry.skillId === activeLevelId ||
        entry.id === activeLevelId ||
        key === activeLevelId) &&
      entry.effectId
    ) {
      list.push(entry.effectId);
    }
  }
  return list;
}

// 渲染条件卡片
function renderConditionCard(label, conditions) {
  if (!conditions.length) return null;
  return el("div", { class: "condition-card" }, [
    el("div", { class: "condition-card-title" }, label),
    el(
      "div",
      { class: "condition-card-body" },
      conditions.map((c) => el("div", { class: "condition-item" }, c)),
    ),
  ]);
}

// 绑定效果链接点击
function bindEffectLinks(body, activeSkillData, skillOpts = {}) {
  body.addEventListener("click", (e) => {
    const link = e.target.closest(".effect-link");
    if (!link) return;
    const effectId = link.dataset.effectId;
    const zStr = link.dataset.z;
    const costVal = link.dataset.cost;
    const defaultParams = {};
    if (zStr) {
      zStr.split(",").forEach((p, idx) => {
        defaultParams[`z${idx + 1}`] = parseFloat(p.trim()) || 0;
      });
    }
    if (costVal != null) defaultParams.cost = parseFloat(costVal) || 0;
    showEffectDetail(effectId, activeSkillData, defaultParams, skillOpts);
  });
}

// ===== 基础属性弹窗 =====
export function showBasicAttributesModal(skillId, skill) {
  const modal = new Modal({
    title: `${skill.name || skillId} - 基础属性`,
    size: "lg",
  });
  const body = modal.getBody();
  body.appendChild(
    el("div", { class: "json-viewer" }, JSON.stringify(skill, null, 2)),
  );
  modal.show();
}

// ===== 单个主动技能弹窗 =====
export function showActiveSkillModal(
  skillName,
  activeId,
  activeSkillData,
  bookSkillUnlockData,
  meditateCanyeData,
  extraOpts = {},
) {
  const groups = findActiveSkillsByActiveId(activeId, activeSkillData);
  const group = groups[0];
  if (!group) return;

  const { baseActive, allActives } = group;
  const modal = new Modal({
    title: `${skillName || baseActive.name || activeId} - 主动技能`,
    size: "lg",
  });
  const body = modal.getBody();

  // 构造技能上下文传递给效果详情
  const { skill, skillAutoData, skillId } = extraOpts;
  const passiveStats =
    skill && skillAutoData && skillId
      ? getPassiveStats(skillId, skillAutoData)
      : null;
  const skillOpts = { skillId, skill, avgAtk: passiveStats?.avgAtk };

  const groupEl = renderActiveSkillGroup(
    group,
    activeSkillData,
    bookSkillUnlockData,
    meditateCanyeData,
    skillOpts,
  );
  body.appendChild(groupEl);

  bindEffectLinks(body, activeSkillData, skillOpts);
  modal.show();
}

// 展示该武学的所有主动技能
export function showAllActiveSkillsModal(
  skillName,
  skillId,
  activeSkillData,
  bookSkillUnlockData,
  meditateCanyeData,
  extraOpts = {},
) {
  const groups = findActiveSkills(skillId, activeSkillData);
  if (groups.length === 0) {
    toast(`「${skillName || skillId}」暂无主动技能`, "info", 1800);
    return;
  }

  const modal = new Modal({
    title: `${skillName || skillId} - 主动技能`,
    size: "lg",
  });
  const body = modal.getBody();

  // 构造技能上下文传递给效果详情
  const { skill, skillAutoData } = extraOpts;
  const passiveStats =
    skill && skillAutoData ? getPassiveStats(skillId, skillAutoData) : null;
  const skillOpts = { skillId, skill, avgAtk: passiveStats?.avgAtk };

  groups.forEach((group) => {
    body.appendChild(
      renderActiveSkillGroup(
        group,
        activeSkillData,
        bookSkillUnlockData,
        meditateCanyeData,
        skillOpts,
      ),
    );
  });

  bindEffectLinks(body, activeSkillData, skillOpts);
  modal.show();
}

// 通过 activeId 查找技能组
function findActiveSkillsByActiveId(activeId, activeSkillData) {
  if (!activeSkillData?.ActiveZhao) return [];
  const baseSkill = activeSkillData.ActiveZhao[activeId];
  if (!baseSkill) return [];
  const skills = [];
  for (let i = 1; i <= 10; i++) {
    const currentId = i === 1 ? activeId : `${activeId}${i}`;
    if (activeSkillData.ActiveZhao[currentId]) {
      skills.push({
        id: currentId,
        level: i,
        data: activeSkillData.ActiveZhao[currentId],
      });
    }
  }
  return [{ activeId, baseActive: baseSkill, allActives: skills }];
}

// 根据主动技能ID查找对应残页的感悟值（toEnergyBase）
// 残页键名规则：去除 activeId 末尾数字后 + "canye"（与 getBookLearnText 一致）
function getMeditateEnergyBase(activeId, meditateCanyeData) {
  if (!meditateCanyeData?.data) return null;
  const m = String(activeId).match(/^(.*?)\d*$/);
  const normalized = m ? m[1] : activeId;
  const canyeKey = `${normalized}canye`;
  const entry = meditateCanyeData.data[canyeKey];
  return entry?.toEnergyBase ?? null;
}

// 渲染单个主动技能组（复用原逻辑）
function renderActiveSkillGroup(
  group,
  activeSkillData,
  bookSkillUnlockData,
  meditateCanyeData,
  skillOpts = {},
) {
  const { activeId, baseActive, allActives } = group;
  const groupEl = el("div", { class: "active-skill-group" });
  // 该武学的潜能效率（用于计算各重熟练度要求）
  const potEfficiency = parseFloat(skillOpts?.skill?.potEfficiency) || 0;

  // 头部
  const typeBadge = baseActive.type
    ? el(
        "span",
        {
          class: `badge ${baseActive.type === "释放" ? "badge-success" : baseActive.type === "攻击" ? "badge-danger" : "badge-muted"}`,
        },
        `${baseActive.type}类`,
      )
    : null;
  const levelNames = {
    1: "低级残页",
    2: "中级残页",
    3: "高级残页",
    4: "顶级残页",
  };
  const levelBadge =
    baseActive.level && levelNames[baseActive.level]
      ? el("span", { class: "badge badge-info" }, levelNames[baseActive.level])
      : null;

  // 感悟标签：根据残页对应的 toEnergyBase 值展示
  const energyBase = getMeditateEnergyBase(activeId, meditateCanyeData);
  const energyBadge =
    energyBase != null
      ? el(
          "span",
          { class: "badge badge-warning" },
          `${energyBase}感悟`,
        )
      : null;

  const header = el("div", { class: "active-skill-header" }, [
    el("div", { class: "header-left" }, [
      el("span", { class: "active-skill-name" }, baseActive.name || activeId),
      ...(typeBadge ? [typeBadge] : []),
      ...(levelBadge ? [levelBadge] : []),
      ...(energyBadge ? [energyBadge] : []),
    ]),
    el(
      "button",
      {
        class: "expand-base-btn",
        "data-active-id": activeId,
        onclick: (e) => {
          const btn = e.currentTarget;
          const pre = groupEl.querySelector(`.base-data-${activeId}`);
          const expanded = btn.dataset.expanded === "true";
          pre.style.display = expanded ? "none" : "block";
          btn.dataset.expanded = !expanded;
          btn.textContent = expanded ? "原始数据 ▾" : "原始数据 ▴";
        },
      },
      "原始数据 ▾",
    ),
  ]);
  groupEl.appendChild(header);

  // 原始数据块
  const baseDataPre = document.createElement("pre");
  baseDataPre.className = `base-data-pre base-data-${activeId}`;
  baseDataPre.textContent = JSON.stringify(baseActive, null, 2);
  baseDataPre.style.display = "none";
  groupEl.appendChild(baseDataPre);

  // 单重（仅 1 重数据）的主动技能同样需要渲染效果内容，与多重展示保持一致
  if (allActives.length >= 1) {
    const firstData = allActives[0].data;
    const isMulti = allActives.length > 1;

    // 学习条件
    const learnConditions = collectConditions("learn", firstData);
    const bookText = getBookLearnText(
      activeId,
      activeSkillData,
      bookSkillUnlockData,
    );
    if (bookText) learnConditions.unshift(bookText);
    const learnCard = renderConditionCard("学习条件", learnConditions);
    if (learnCard) groupEl.appendChild(learnCard);

    // 使用条件
    const useConditions = collectConditions("use", firstData);
    if (baseActive.methods != null) {
      const methodName = getMethodCN(Number(baseActive.methods));
      if (methodName) useConditions.push(`准备在【${methodName}】位置`);
    }
    const useCard = renderConditionCard("使用条件", useConditions);
    if (useCard) groupEl.appendChild(useCard);

    // 各重数差异（仅多重时展示“差异”表头与折叠切换，单重直接展示效果行）
    const levelSection = el("div", { class: "level-diff-section" });
    const wuxing = getWuxing();
    // 悟性入口：多重时放在标题栏统一展示，单重时放在该重指标条末尾
    const wuxingEntry =
      potEfficiency > 0
        ? el("span", { class: "wuxing-entry" }, [
            "悟性",
            el("span", { class: "prof-req-wuxing" }, String(wuxing)),
            el("span", { class: "prof-req-edit" }, "修改"),
          ])
        : null;

    if (isMulti) {
      const toggle = el("span", { class: "level-diff-toggle" }, "展开 ▾");
      toggle.addEventListener("click", () => {
        const expanded = toggle.dataset.expanded === "true";
        levelSection.querySelectorAll(".level-row").forEach((row) => {
          if (parseInt(row.dataset.level, 10) <= 8) {
            row.classList.toggle("is-collapsed", expanded);
          }
        });
        toggle.dataset.expanded = String(!expanded);
        toggle.textContent = expanded ? "展开 ▾" : "收起 ▴";
      });
      levelSection.appendChild(
        el("div", { class: "level-diff-header" }, [
          el("span", { class: "level-diff-title" }, "各重数差异"),
          el("div", { class: "level-diff-actions" }, [wuxingEntry, toggle]),
        ]),
      );
    }

    allActives.forEach((skill, index) => {
      if (index > 9) return;

      // 指标条：内力消耗 / PVP冷却 / 熟练度要求
      const metrics = [];
      if (skill.data.cost != null) {
        metrics.push(createMetricChip("内力消耗", String(skill.data.cost)));
      }
      if (skill.data.pvpcd != null) {
        metrics.push(createMetricChip("PVP冷却", String(skill.data.pvpcd)));
      }
      // 熟练度要求：3000 × 重数³ / 悟性加成后的转化率
      const req = calcProficiencyReq(skill.level, potEfficiency, wuxing);
      if (req != null) {
        metrics.push(
          el(
            "span",
            {
              class: "metric-chip proficiency-req",
              dataset: { level: skill.level },
            },
            [
              el("span", { class: "metric-chip-label" }, "熟练度要求"),
              el(
                "span",
                { class: "metric-chip-value prof-req-val" },
                req.toLocaleString(),
              ),
            ],
          ),
        );
      }
      if (!isMulti) metrics.push(wuxingEntry);

      // 内容：描述 + 主动 / 入场 / 被动效果
      const parts = [];
      if (skill.data.desc != null) {
        parts.push(
          el("div", { class: "level-desc" }, [
            el("span", { class: "level-desc-label" }, "描述"),
            String(skill.data.desc),
          ]),
        );
      }

      const activeRawStrings = skill.data.effects
        ? [skill.data.effects]
        : [];
      const activeBlock = createEffectBlock(
        "主动效果",
        parseEffects(skill.data.effects),
        activeSkillData,
        skill.data.cost,
        activeRawStrings,
      );
      if (activeBlock) parts.push(activeBlock);

      const enterRawStrings = getEnterEffectStrings(activeSkillData, skill.id);
      const enterEffects = enterRawStrings.flatMap((s) => parseEffects(s));
      const enterBlock = createEffectBlock(
        "入场效果",
        enterEffects,
        activeSkillData,
        undefined,
        enterRawStrings,
      );
      if (enterBlock) parts.push(enterBlock);

      const passiveRawStrings = getPassiveEffectStrings(
        activeSkillData,
        skill.id,
      );
      const passiveEffects = passiveRawStrings.flatMap((s) =>
        parseEffects(s),
      );
      const passiveBlock = createEffectBlock(
        "被动效果",
        passiveEffects,
        activeSkillData,
        undefined,
        passiveRawStrings,
      );
      if (passiveBlock) parts.push(passiveBlock);

      // 单重时不默认隐藏第 1 重（多重时仍默认隐藏前 8 重）
      const isHidden = isMulti && index < 8;
      levelSection.appendChild(
        el(
          "div",
          {
            class: isHidden ? "level-row is-collapsed" : "level-row",
            "data-level": index + 1,
          },
          [
            el("div", { class: "level-head" }, [
              el("span", { class: "level-label" }, `第${skill.level}重`),
              el("div", { class: "metric-bar" }, metrics),
            ]),
            el("div", { class: "level-content" }, parts),
          ],
        ),
      );
    });

    groupEl.appendChild(levelSection);
  }

  // 点击悟性「修改」打开悟性输入弹窗，保存后刷新当前弹窗内所有熟练度要求展示
  groupEl.addEventListener("click", (e) => {
    if (!e.target.closest(".prof-req-edit")) return;
    const wuxing = getWuxing();
    showWuxingInputModal(wuxing, (newWuxing) => {
      if (!setWuxing(newWuxing)) return;
      const scope = groupEl.closest(".modal-body") || groupEl;
      refreshProficiencyReqs(scope, potEfficiency, newWuxing);
      toast(`悟性已保存为 ${newWuxing}`, "success", 1500);
    });
  });

  return groupEl;
}

// ===== 被动技能弹窗 =====
// 数值格式化：消除浮点误差（原始数据存在 0.7000000000000001 这类值）
function formatPassiveNumber(val, digits = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0";
  return String(Number(n.toFixed(digits)));
}

export function showPassiveSkillsModal(skillName, skillId, skillAutoData) {
  const passiveSkills = skillAutoData?.[skillId];
  const modal = new Modal({
    title: `${skillName || skillId} - 被动招式`,
    size: "lg",
  });
  const body = modal.getBody();

  if (!passiveSkills) {
    body.appendChild(
      el("div", { class: "empty-state" }, [
        el("div", { class: "empty-state-icon" }, "—"),
        el("p", {}, "该武学没有关联的被动技能"),
      ]),
    );
    modal.show();
    return;
  }

  const skills = Object.values(passiveSkills).map((s) => {
    const rawTitle = s.skillText || "";
    // 拆出「第N招」与招式名，供移动端卡片分层展示
    const matched = /^(第[一二三四五六七八九十百]+招)[：:]\s*(.*)$/.exec(rawTitle);
    return {
      skillText: rawTitle,
      order: matched ? matched[1] : "",
      name: matched ? matched[2] : rawTitle,
      action: s.action || "",
      atk: formatPassiveNumber(s.atk),
      dam: formatPassiveNumber(s.dam),
      hitRate: formatPassiveNumber(s.hitRate),
      duration: formatPassiveNumber(
        (Number(s.preDuration) || 0) + (Number(s.aftDuration) || 0),
      ),
      damageType: s.damageType || "",
      lv: s.lv,
    };
  });

  // 桌面端：表格（与主动技能风格统一）
  const tableWrap = el("div", { class: "passive-table-wrap" });
  const table = el("table", { class: "passive-table" });
  table.appendChild(
    el("thead", {}, [
      el("tr", {}, [
        el("th", {}, "技能效果"),
        el("th", {}, "描述"),
        el("th", {}, "攻击系数"),
        el("th", {}, "附加伤害"),
        el("th", {}, "命中系数"),
        el("th", {}, "前后摇"),
        el("th", {}, "伤害类型"),
        el("th", {}, "解锁等级"),
      ]),
    ]),
  );

  const tbody = el("tbody", {});
  // 移动端：卡片列表（8 列表格在窄屏无法完整展示，改为竖排卡片）
  const cardList = el("div", { class: "passive-move-list" });

  skills.forEach((s) => {
    tbody.appendChild(
      el("tr", {}, [
        el("td", {}, s.skillText),
        el("td", {}, s.action),
        el("td", {}, s.atk),
        el("td", {}, s.dam),
        el("td", {}, s.hitRate),
        el("td", {}, s.duration),
        el("td", {}, s.damageType),
        el("td", {}, s.lv ? String(s.lv) : ""),
      ]),
    );

    const tags = [];
    if (s.damageType) {
      tags.push(el("span", { class: "badge badge-muted" }, s.damageType));
    }
    tags.push(
      el(
        "span",
        { class: `badge ${s.lv ? "badge-info" : "badge-success"}` },
        s.lv ? `Lv${s.lv}` : "初始",
      ),
    );

    cardList.appendChild(
      el("div", { class: "passive-move-card" }, [
        el("div", { class: "passive-move-head" }, [
          el("div", { class: "passive-move-title" }, [
            s.order
              ? el("span", { class: "passive-move-order" }, s.order)
              : null,
            el("span", { class: "passive-move-name" }, s.name || "招式"),
          ]),
          el("span", { class: "passive-move-tags" }, tags),
        ]),
        el("div", { class: "passive-move-stats" }, [
          el("div", { class: "passive-move-stat" }, [
            el("span", { class: "stat-k" }, "攻击系数"),
            el("span", { class: "stat-v" }, s.atk),
          ]),
          el("div", { class: "passive-move-stat" }, [
            el("span", { class: "stat-k" }, "附加伤害"),
            el("span", { class: "stat-v" }, s.dam),
          ]),
          el("div", { class: "passive-move-stat" }, [
            el("span", { class: "stat-k" }, "命中系数"),
            el("span", { class: "stat-v" }, s.hitRate),
          ]),
          el("div", { class: "passive-move-stat" }, [
            el("span", { class: "stat-k" }, "前后摇"),
            el("span", { class: "stat-v" }, s.duration),
          ]),
        ]),
        s.action
          ? el("div", { class: "passive-move-desc" }, s.action)
          : null,
      ]),
    );
  });

  table.appendChild(tbody);
  tableWrap.appendChild(table);
  body.appendChild(tableWrap);
  body.appendChild(cardList);

  modal.show();
}

// ===== 计算被动技能基础数据（供卡片展示） =====
export function getPassiveStats(skillId, skillAutoData) {
  const passiveSkills = skillAutoData?.[skillId];
  if (!passiveSkills) return null;
  const skills = Object.values(passiveSkills);
  let totalAtk = 0,
    totalDam = 0,
    totalHitRate = 0,
    totalDuration = 0;
  skills.forEach((s) => {
    totalAtk += s.atk || 0;
    totalDam += s.dam || 0;
    totalHitRate += s.hitRate || 0;
    totalDuration += (s.preDuration || 0) + (s.aftDuration || 0);
  });
  const count = skills.length;
  const avg = (v) => (count > 0 ? (v / count).toFixed(2) : "0.00");
  return {
    count,
    avgAtk: avg(totalAtk),
    avgDam: avg(totalDam),
    avgHitRate: avg(totalHitRate),
    avgDuration: avg(totalDuration),
  };
}
