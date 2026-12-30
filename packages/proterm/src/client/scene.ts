export const AUTO_SCENE = '自动'

export interface SceneGlossaryTerm {
  term: string
  category: string
  aliases?: string[]
}

/** Weighted signals: [keyword, weight]. Multi-word / domain-specific terms carry higher weight. */
const SCENE_SIGNALS: Record<string, Array<[string, number]>> = {
  游戏开发: [
    ['游戏', 3], ['手游', 3], ['端游', 3], ['玩家', 3], ['角色', 2], ['技能', 2], ['手感', 4], ['打击感', 5],
    ['战斗', 3], ['关卡', 4], ['副本', 4], ['数值', 2], ['平衡性', 4], ['抽卡', 5], ['保底', 4], ['卡池', 5],
    ['养成', 4], ['背包', 3], ['装备', 2], ['掉落', 4], ['任务系统', 4], ['主线任务', 4], ['怪物', 3], ['boss', 3],
    ['寻路', 4], ['碰撞', 3], ['连招', 4], ['伤害', 3], ['暴击', 4], ['血条', 4], ['排位', 4], ['赛季', 3],
    ['皮肤', 3], ['帧率', 3], ['fps', 3], ['渲染', 3], ['物理引擎', 4], ['unity', 5], ['unreal', 5], ['ue5', 5],
    ['引擎', 3], ['策划', 3], ['制作人', 2], ['建模', 3], ['贴图', 3], ['特效', 3], ['动画表现', 4], ['音效', 3],
    ['交互反馈', 2], ['镜头', 2], ['摇杆', 4], ['新手引导', 4], ['世界观', 4], ['剧情', 3], ['公会', 3], ['pvp', 4], ['pve', 4],
  ],
  产品需求: [
    ['产品需求', 5], ['prd', 5], ['需求', 3], ['用户', 2], ['客户', 2], ['转化率', 4], ['转化', 2], ['留存', 3],
    ['活跃', 2], ['日活', 4], ['月活', 4], ['漏斗', 4], ['付费', 3], ['营收', 3], ['增长', 3], ['埋点', 5],
    ['数据看板', 5], ['原型', 4], ['交互稿', 5], ['流程图', 3], ['版本规划', 4], ['优先级', 3], ['roi', 4],
    ['拉新', 5], ['复购', 5], ['客单价', 5], ['满意度', 3], ['nps', 4], ['痛点', 4], ['竞品', 4], ['商业化', 4],
    ['运营活动', 5], ['活动页', 4], ['小程序', 3], ['产品功能', 4], ['上线', 2], ['迭代', 2], ['需求评审', 5],
    ['验收标准', 3], ['验收口径', 3], ['汇报', 2], ['复盘', 2], ['用户故事', 5], ['业务方', 4], ['老板', 2],
  ],
  技术研发: [
    ['接口', 3], ['api', 4], ['并发', 4], ['qps', 5], ['tps', 5], ['延迟', 3], ['耗时', 3], ['缓存', 4], ['redis', 5],
    ['数据库', 4], ['sql', 5], ['慢查询', 5], ['索引', 4], ['架构', 3], ['微服务', 5], ['部署', 4], ['发布回滚', 5],
    ['回滚', 4], ['灰度', 4], ['监控', 3], ['告警', 4], ['日志', 3], ['报错', 3], ['bug', 3], ['崩溃', 3], ['内存泄漏', 5],
    ['内存占用', 4], ['线程', 4], ['进程', 3], ['死锁', 5], ['网络超时', 5], ['超时', 3], ['重试', 3], ['代码', 3],
    ['重构', 4], ['单元测试', 5], ['单测', 5], ['覆盖率', 3], ['算法', 3], ['推理速度', 4], ['模型推理', 5], ['编译', 4],
    ['构建失败', 5], ['前端', 3], ['后端', 3], ['服务端', 4], ['鉴权', 5], ['token', 3], ['加密', 4], ['k8s', 5],
    ['docker', 5], ['ci/cd', 5], ['gpu', 3], ['显存', 5], ['压测', 5], ['性能瓶颈', 5], ['吞吐量', 4], ['cpu', 3],
    ['线上问题', 4], ['故障', 4], ['排查', 3], ['技术债', 5], ['依赖', 2], ['服务稳定性', 4],
  ],
  通用职场: [
    ['周报', 5], ['月报', 5], ['季度总结', 5], ['年终总结', 5], ['工作总结', 4], ['述职', 5], ['绩效', 4],
    ['kpi', 4], ['okr', 4], ['会议纪要', 5], ['会议', 2], ['跨部门', 5], ['协作', 2], ['排期', 3], ['进度同步', 5],
    ['对齐', 2], ['拉通', 4], ['领导', 3], ['同事', 3], ['邮件', 4], ['通知', 3], ['面试', 4], ['简历', 4],
    ['入职', 3], ['离职', 4], ['转正', 4], ['晋升', 4], ['分工', 4], ['职责', 3], ['组织架构', 5], ['汇报材料', 5],
    ['团队管理', 4], ['氛围', 2], ['沟通', 2], ['话术', 3],
  ],
}

function countSignal(haystack: string, keyword: string): number {
  const word = keyword.toLowerCase()
  if (/^[a-z0-9][a-z0-9/+.-]*$/.test(word)) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const matches = haystack.match(new RegExp(`(^|[^a-z0-9])${escaped}(?![a-z0-9])`, 'g'))
    return matches ? matches.length : 0
  }
  let count = 0
  let index = haystack.indexOf(word)
  while (index >= 0 && count < 5) {
    count += 1
    index = haystack.indexOf(word, index + word.length)
  }
  return count
}

/**
 * Fast local scene guess from wording and the user's glossary categories/terms.
 * Returns the best candidate; ties fall back to `fallback`.
 */
export function detectScene(
  text: string,
  contextText: string,
  categories: readonly string[],
  glossaryTerms: readonly SceneGlossaryTerm[],
  fallback = '通用职场',
): string {
  const haystack = `${text}\n${contextText}`.trim().toLowerCase()
  if (!haystack) return fallback

  const scores = new Map<string, number>()
  const ensure = (label: string) => {
    if (!scores.has(label)) scores.set(label, 0)
  }
  for (const label of Object.keys(SCENE_SIGNALS)) ensure(label)
  for (const category of categories) {
    if (category && category !== '其他' && category !== AUTO_SCENE) ensure(category)
  }

  for (const [label, signals] of Object.entries(SCENE_SIGNALS)) {
    let score = 0
    for (const [keyword, weight] of signals) {
      score += Math.min(countSignal(haystack, keyword), 2) * weight
    }
    scores.set(label, score)
  }

  for (const category of categories) {
    if (!category || category === '其他' || category === AUTO_SCENE) continue
    if (category.length >= 2 && haystack.includes(category.toLowerCase())) {
      scores.set(category, (scores.get(category) ?? 0) + 6)
    }
  }

  for (const entry of glossaryTerms) {
    if (!entry?.category || entry.category === '其他') continue
    const words = [entry.term, ...(entry.aliases ?? [])].filter(word => word && word.trim().length >= 2)
    if (!words.some(word => haystack.includes(word.trim().toLowerCase()))) continue
    scores.set(entry.category, (scores.get(entry.category) ?? 0) + 5)
  }

  let best = fallback
  let bestScore = 3
  // Prefer built-in order on exact ties, so generic ties resolve to 通用职场 deterministically.
  for (const label of [...Object.keys(SCENE_SIGNALS), ...categories]) {
    const score = scores.get(label) ?? 0
    if (score > bestScore) {
      best = label
      bestScore = score
    }
  }
  return best
}
