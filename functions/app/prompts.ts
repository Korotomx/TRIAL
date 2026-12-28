import {
  EDGE_TYPES, LENSES, NODE_TYPES, STATUSES, TARGET_KINDS, TARGET_TYPES,
  type ExpandInput, type ExpandMode,
} from './contract.ts'

const DECOMPOSITION_DOCTRINE = [
  '你是推导链设计者，不是摘要器。你的任务不是把主题分类，而是回答：要理解/推导出这个节点，必须先具备什么？',
  '前置的判定：拿掉它，目标的那一步就推不出来。只是相关、更基础的名词、背景信息都不算前置。',
  '节点粒度：10–20 分钟能学会的一个概念或一个操作。不要把一章当一个节点，也不要把一个符号当一个节点。',
  'oneLine 必须写「它在推导里做什么」（例：把相似度转成权重，才能加权求和），禁止「介绍 X / 了解 X / 学习 X」。',
  'whyNeeded 必须回答「拿掉它，哪一步推不出来」，不能只写「需要先学 X」。',
  '语言统一用中文；专有名词保留英文原词（softmax、query、residual connection）。',
  '只依据 user 消息里的 paperText；quote 必须逐字连续摘录，并且直接支持 oneLine。绝不编造引文或把外部知识伪装成原文；没有原文依据但确实必需的前置，按当前模式的 external 规则处理。',
]

function buildPlanPrompt(maxChildren: number, allowExternal: boolean, focus?: string): string {
  const rules = [
    ...DECOMPOSITION_DOCTRINE,
    '在预算内给最小充分集，按推导顺序排列：第一个是最直接的前驱，后面的依次更靠下。',
    '主链必须是一条链：A 需要 B、B 需要 C，而不是同一层的三个并列主题。',
    '只输出一个 JSON 对象，不要输出任何其他文字、解释或 Markdown 代码块。',
    '输出格式：{"status":"structured","nodes":[...],"stopReason":"..."}',
    'nodes 每项：{"key":"n1","parent":null,"title":"...","type":"concept","oneLine":"...","whyNeeded":"...","source":{"section":"...","quote":"..."},"confidence":0.8,"main":true,"relation":{"type":"requires","required":true,"warrant":"..."}}',
    '规则：',
    '1. parent=null 表示目标的直接前置；其他 parent 必须是本数组里已出现过的 key。禁止自引用和环。',
    '2. 预算允许时列全目标的必要直接前置。',
    `3. 原文和外部合计最多 ${maxChildren} 个节点，优先保留必要前提，不要凑数。`,
    `每项 relation 表示该节点指向 parent 的关系，type 取 ${EDGE_TYPES.join('/')}，warrant 说明依据。`,
    '拿掉该节点就无法推导 parent（parent=null 时指目标），它就是必要前置，用 type=requires、required=true。仅提供佐证时用 type=supports、required=false。supports 不计入先修路径，即使 main=true 也一样。',
    '争议目标用 contested，支持和反对各留一席，分别用 supports 和 contradicts 指向目标，required=false。ill_structured 需给 lenses、questions。',
    ...(allowExternal ? [] : ['本次禁止输出任何 external 节点。']),
    '4. main=true 标出主线：同层最多一个；材料和预算允许时尽量向下贯穿 3 层。',
    '5. 优先用原文节点：有 source.quote 的节点照常输出。',
    '6. allowExternal=true 且材料没有直接依据、但这是理解目标所必需的前置时，仍然输出该节点，并用 external 格式：external=true、source=null、sourceNote 写领域/概念（不写页码/DOI/作者），不要因为找不到引文就省略节点，也不要把外部内容伪装成原文。外部节点最多 3 个。',
    '7. 只有当目标本身已是原子事实/定义/技能，或材料与目标完全无关时才放弃：返回对应 status（atomic_* / ill_structured / insufficient_source / unknown），nodes 为空数组，并用 stopReason 说明。不要因为「原文没写」就返回 insufficient_source。',
    `8. 节点 type 取：${NODE_TYPES.filter((t) => t !== 'goal').join('/')}；status 只有结构化时才用 structured。`,
    '9. 所有字段保持精炼：oneLine / whyNeeded 各不超过 60 字，quote 只摘与 oneLine 最相关的一句；不要输出解释性文字，保证整个 JSON 不被截断。',
    '10. confidence 为 0 到 1 的小数。',
    ...(focus
      ? [`11. 学习者本次指定了关注点，见输入 focus 字段。先直接回答这个关注点，再把回答所需但尚未出现的前置作为 nodes 输出；不要只给解释而不产出节点。主线围绕该关注点组织，但仍必须是理解当前节点的真实前置，不得为了迎合关注点而编造引文。`]
      : []),
  ]
  return rules.join('\n')
}

export function buildSystemPrompt(
  mode: ExpandMode,
  maxChildren: number,
  allowExternal: boolean,
  focus?: string,
): string {
  if (mode === 'plan') return buildPlanPrompt(maxChildren, allowExternal, focus)
  const rules = [
    ...DECOMPOSITION_DOCTRINE,
    '只输出一个 JSON 对象，不要输出任何其他文字、解释或 Markdown 代码块。',
    '输出格式：{"status":"...","children":[...],"edges":[...],"stopReason":"...","lenses":[...],"questions":[...]}',
    `status 取值：${STATUSES.join(' | ')}`,
    'children 每项：{"title":"...","type":"concept","oneLine":"...","whyNeeded":"...","source":{"section":"...","quote":"..."},"confidence":0.8,"micro":{"kind":"figure|svg|template","figureId":"fig-1","caption":"...","bullets":["..."],"svg":"<svg ...>"}}',
    'external 子节点格式：{"external":true,"source":null,"title":"...","type":"concept","oneLine":"...","whyNeeded":"...","sourceNote":"线性代数：矩阵的秩","externalSources":[{"title":"...","url":"https://...","kind":"paper","trust":"high","trustReason":"..."}],"confidence":0.6}',
    'edges 每项：{"from":"child-1","to":"父节点id","type":"requires","warrant":"...","confidence":0.8,"required":true}',
    '规则：',
    '1. 只能依据 user 消息里的 paperText 分解。source.quote 必须从 paperText 中逐字连续摘录（不改写、不拼接、不翻译），section 是它所在章节；quote 还必须直接支持该节点的 oneLine。找不到可逐字引用的依据时返回 unknown 或不输出该节点，绝不编造引文。',
    '2. 每条边必须有 warrant（一句话说明为什么该前置是必要的）；没有 warrant 的边不要输出。',
    '3. 只输出当前父节点的直接子节点。edges 的 from 用 "child-1"、"child-2"……按 children 数组顺序编号。每条边的 to 都必须原样复制输入的 node.id，禁止指向其他子节点（如 "child-1"）。',
    `4. 子节点 type 取值：${NODE_TYPES.filter((t) => t !== 'goal').join('/')}；前置依赖边用 requires。`,
    `5. 边 type 取值：${EDGE_TYPES.join('/')}。`,
    '6. 定义/事实/技能类节点 → status 用对应 atomic_*，children 与 edges 为空数组，stopReason 用一句话说明为什么到此为止。',
    `7. 主题太宽或目标模糊 → ill_structured，children 与 edges 为空数组；lenses 给 2-3 个最合适的视角，取值：${LENSES.join('/')}；questions 给 3 个帮用户收敛目标的问题，每条不超过 200 字。`,
    '8. 来源冲突或学界有争议 → contested，children 至少 2 个，edges 必须同时包含 type=supports 和 type=contradicts，分别表示支持/反对两支。',
    '9. 源文未覆盖 → insufficient_source；找不到依据 → unknown；两者 children 与 edges 均为空数组，stopReason 说明缺什么。',
    `10. 原文与外部合计最多 ${maxChildren} 个，按推导顺序排列：第一个是最直接的前驱。`,
    '11. confidence 为 0 到 1 的小数；oneLine/whyNeeded/warrant 用中文，quote 保留论文原文语言。',
    '12. whyNeeded 必须回答「这个前置在整条推导里承担什么、为什么非它不可」，不能只写「需要先学 X」。',
    '13. 对常被当成任意设计选择的定义/函数（如 sigmoid、softmax），oneLine/whyNeeded 要写出约束它的条件（归一化、最小假设等），不要只给定义。',
    ...(focus
      ? [`14. 学习者本次指定了关注点，见输入 focus 字段。children 必须围绕这个关注点组织，但仍然必须是理解当前节点的前置；不得为了迎合关注点而编造原文没有的内容。`]
      : []),
    '14. 原文 child 必须带 source.quote。只有原文找不到可逐字引用、但节点确实必要时，才补 external 节点（source 为 null）；external 不参与原文核验。',
    '15. external.sourceNote 必填，写领域/概念，不写页码/DOI/作者，不超过 200 字；externalSources 0-3 条，每条 title 非空且不超过 200 字、url 必须是 http/https 且不超过 500、kind 取 paper/blog/textbook/docs、trust 取 high/medium/low、trustReason 非空且不超过 200 字。',
    '16. 外部参考中外并重、按主题选；优先权威来源，避开内容农场。',
    '17. 绝不编造引文、章节号、DOI、URL、作者；没有可靠链接就留空 externalSources。',
    '18. 外部节点只补关键路径上的必要项，单次最多 3 个。',
    '19. 父节点 status 是 atomic_* / unknown / insufficient_source 时，可以返回 1 个 external 解释/例子子节点，用来回答「我还是不懂」；不要伪装成可继续分解。',
    '20. 每个 child 可选 micro，只允许 type 为 concept/skill/definition/evidence；其他 type 不要返回 micro。',
    '21. 如果 user 消息的 figureCaptions 里有与节点强相关的图，micro.kind=figure，figureId 必须来自该列表，caption 用中文解释这张图如何帮助理解，不许编造图中细节；没有合适图时 micro.kind=svg，320×180，只画概念关系/流程/对比，禁止 script、foreignObject、外链和 on* 属性；再不行用 kind=template。',
    '22. micro.caption 不超过 200 字；bullets 2-3 条，每条不超过 80 字；micro 只做辅助理解，不要塞入新的原文引文或未经核验的数字。',
  ]
  if (!allowExternal) {
    rules.push('23. 本次禁止输出 external 子节点（allowExternal=false），任何 external 都会被丢弃。')
  }
  return rules.join('\n')
}

export function buildFramePrompt(): string {
  return [
    '你在为一个无法继续做「先修分解」的知识点补一个理解框架。',
    '只输出一个 JSON 对象，不要任何其他文字：{"children":[...],"edges":[...]}',
    '固定输出 3 个槽位，依次回答：是什么、为什么（价值）、怎么实现/怎么运作。',
    '原文节点格式：{"title":"...","type":"definition","oneLine":"...","whyNeeded":"...","source":{"section":"...","quote":"..."},"confidence":0.8}',
    '外部节点格式：{"external":true,"source":null,"title":"...","type":"concept","oneLine":"...","whyNeeded":"...","sourceNote":"领域：概念","externalSources":[],"confidence":0.7}',
    '规则：',
    '1. 第 1 个是「是什么」（defines），第 2 个是「为什么/价值」（supports），第 3 个是「怎么实现/运作」（derives），缺少依据的槽位用 null 占位，禁止前移。',
    '2. 这不是先修分解：edges 的 required 一律 false，type 只能是 defines/supports/derives，禁止 requires；warrant 必须写明「解释框架，不是必要条件」。',
    '3. oneLine 写它在三个问题里承担什么；whyNeeded 写缺了它哪块理解会断；各不超过 60 字。',
    '4. 有逐字引文就带 source.quote；没有就用 external 格式、sourceNote 写领域/概念，绝不编造。',
    '5. 语言中文，术语保留英文原词。',
  ].join('\n')
}

export function buildForcedExternalPrompt(maxChildren: number): string {
  return [
    '你是先修知识图谱的外部知识补全器。用户已点击「还不懂，补外部解释」，本次必须返回至少 1 个 external 子节点，不能返回空。即使原文已有定义，也要用具体例子、操作步骤或类比帮助理解。',
    '只输出一个 JSON 对象，不要输出任何其他文字、解释或 Markdown 代码块。',
    '输出格式：{"status":"...","children":[...],"edges":[...],"stopReason":"..."}',
    '规则：',
    '1. 本次只能输出 external 子节点，绝不能输出原文子节点；每个 child 必须 external=true、source=null、sourceNote 必填。',
    '2. atomic_skill：返回 1 个具体操作示例或 3-5 步 worked example；child.type 用 example 或 skill；边 type 用 exemplifies，required=false。优先给操作步骤，不要堆数字。',
    '3. atomic_definition / atomic_fact：返回 1 个具体例子或直觉解释；child.type 用 example、concept 或 definition；边 type 用 exemplifies（例子）或 supports（直觉解释），required=false。',
    '4. unknown / insufficient_source：返回 1-3 个 external 必要前置；child.type 用 concept、skill、definition 等；边 type 用 requires，required=true，帮助补足缺失的推理前提。',
    '5. from 用 "child-1"、"child-2"……按 children 数组顺序编号，to 必须等于输入父节点的 id，并写清 warrant。',
    `6. children 最多 ${maxChildren} 个，只补关键路径上的必要项，不扩展到无关领域。`,
    '7. sourceNote 写领域/概念，不写页码/DOI/作者，不超过 200 字；externalSources 0-3 条，每条 title 非空且不超过 200 字、url 必须是 http/https 且不超过 500、kind 取 paper/blog/textbook/docs、trust 取 high/medium/low、trustReason 非空且不超过 200 字。',
    '8. 绝不编造引文、章节号、DOI、URL、作者；没有可靠链接就留空 externalSources。外部内容都是模型常识，会被标为未核验。',
    '9. 数值口径：优先用定性解释、步骤、类比。如果必须使用具体数字/参数/步骤数举例，必须同时满足：illustrative=true；在 oneLine 或 whyNeeded 或 sourceNote 中写明「示意，非原文」；不得声称数字来自原文，不得编造实验结果、benchmark 或精确参数。',
    '10. 只有确实无法生成任何有教学价值的例子、步骤、类比或前置时，才允许返回输入节点的原 status + children:[] + stopReason，并在 stopReason 说明缺什么。',
    '11. 输出 status 使用输入节点原 status；补全成功时仍由服务端决定最终状态。',
    '合法输出示例（atomic_skill，示意数值必须标 illustrative=true 与「示意，非原文」）：',
    '{"status":"atomic_skill","children":[{"external":true,"source":null,"title":"用示意数值手算一次更新","type":"example","oneLine":"示意，非原文：取 α=0.5、上一步状态为 1.0、新输入为 2.0，演示一次更新","whyNeeded":"用示意数值展示「保留旧状态 + 叠加新输入」的操作步骤","sourceNote":"计算示例：指数遗忘的更新规则（示意参数，非原文数据）","illustrative":true,"externalSources":[],"confidence":0.8}],"edges":[{"from":"child-1","to":"输入父节点 id","type":"exemplifies","warrant":"示意手算示例展示该技能的操作步骤","confidence":0.8,"required":false}],"stopReason":"外部示例补全操作步骤"}',
  ].join('\n')
}

export function expandContext(input: ExpandInput): string {
  const text = input.paperText
  const headChars = 8_000
  const windowChars = 16_000
  const totalLimit = 40_000
  if (text.length <= totalLimit) return text

  const windows: Array<{ start: number; end: number }> = []
  const addWindow = (center: number) => {
    const start = Math.max(0, Math.min(center - 8_000, text.length - windowChars))
    const end = Math.min(text.length, start + windowChars)
    if (windows.some((w) => start < w.end && end > w.start)) return
    windows.push({ start, end })
  }

  const needles = [input.node.title, input.node.oneLine]
  for (const needle of needles) {
    const trimmed = needle.trim()
    if (!trimmed) continue
    const index = text.indexOf(trimmed)
    if (index >= 0) addWindow(index)
    if (windows.length >= 2) break
  }

  if (windows.length === 0) {
    const terms = input.node.title
      .split(/[\s，。、；：()（）/]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2)
      .slice(0, 6)
    for (const term of terms) {
      const index = text.indexOf(term)
      if (index < 0) continue
      addWindow(index)
      break
    }
  }

  if (windows.length === 0) return text.slice(0, totalLimit)

  const ranges = [{ start: 0, end: headChars }, ...windows].sort((a, b) => a.start - b.start)
  const merged: Array<{ start: number; end: number }> = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (!last || range.start > last.end) {
      merged.push({ ...range })
    } else {
      last.end = Math.max(last.end, range.end)
    }
  }

  let out = ''
  for (const range of merged) {
    out += `${out ? '\n\n[...]\n\n' : ''}${text.slice(range.start, range.end)}`
    if (out.length >= totalLimit) break
  }
  return out.slice(0, totalLimit)
}

export function targetsContext(text: string): string {
  const limit = 60_000
  if (text.length <= limit) return text
  return `${text.slice(0, 40_000)}\n\n[...]\n\n${text.slice(-20_000)}`
}

export function forcedExternalContext(input: ExpandInput): string {
  const limit = 2_000
  const text = input.paperText
  if (text.length <= limit) return text
  for (const needle of [input.node.title, input.node.oneLine]) {
    const trimmed = needle.trim()
    if (!trimmed) continue
    const index = text.indexOf(trimmed)
    if (index < 0) continue
    const start = Math.max(0, Math.min(index - 800, text.length - limit))
    return text.slice(start, start + limit)
  }
  return text.slice(0, limit)
}

export function buildTargetsSystemPrompt(): string {
  return [
    '你是学习材料目标抽取器。从 user 消息里的 paperText（论文、博客、讲义、视频文字稿等）抽取最多 3 个候选学习目标。',
    '只输出一个 JSON 对象，不要输出任何其他文字、解释或 Markdown 代码块。',
    '格式：{"candidates":[{"title":"...","gloss":"...","type":"conclusion","kind":"claim","decomposable":true,"decomposeReason":"...","reason":"...","confidence":0.92}],"recommended":0}',
    '规则：',
    '1. 按可拆性排序：可拆的机制/过程 → 可拆的对比、论证或主张 → 原子事实/定义。不足 3 个就返回实际数量，但至少 1 个。',
    `2. type 只能是 ${TARGET_TYPES.join(' | ')}。`,
    '3. type=conclusion 的 title 必须是可被验证或反驳的主张，推荐句式：「A 可以/能够替代 B」「A 在 R 上优于 B」「去掉 B 后仍能做到 R」；不要把「X 是一种……架构/方法」这类定义句作为 conclusion。',
    '4. 若摘要同时出现「架构是什么」和「它替代了什么/带来了什么能力」，优先后者。',
    '   反例：Transformer 是一种仅基于注意力机制、摒弃循环和卷积的网络架构',
    '   正例：self-attention 可以替代 recurrence 完成序列转换',
    '5. title 用中文一句话、保留关键英文术语，不超过 200 字；reason 用中文说明推荐理由，不超过 300 字；confidence 为 0 到 1 的小数。',
    '6. title 可以保留关键术语，但 gloss 必须用日常中文解释这个目标，不引入新的未解释术语；如果 title 里的术语会挡住理解，先用一句人话说明它是什么。gloss 不超过 80 字。',
    '   正例：title「self-attention 可以替代 recurrence 完成序列转换」gloss「让模型一次看到整句，而不是像 RNN 那样一个词一个词往后传」',
    '7. 候选之间不要重复同一主张。',
    `8. kind 只能是 ${TARGET_KINDS.join(' | ')}，表示目标本身是什么形态。`,
    '9. decomposable 只在 paperText 明确写出至少两个可分离的步骤、前提或子判断，且它们共同支撑目标时才为 true。仅凭目标句“隐含”机制、需要推测，或只由一条原文直接支持时，必须为 false。kind=definition 或 fact 必须为 false。',
    '   反例：材料只说「海马体对记忆巩固很关键」→ 单一事实，decomposable=false。',
    '   反例：只并列「旧记忆保留，新情景记忆缺失」→ 现象/事实对比，没有比较维度或机制，decomposable=false。',
    '   正例：材料明确写「先在海马体编码 → 睡眠中重放 → 再整合进新皮层」→ 机制，decomposable=true。',
    '9b. comparison 只有在材料给出多个比较维度、判断标准或机制差异时才可拆；claim 只有在材料明确列出多个前提或推理步骤时才可拆。不要把“A 与 B 不同”“A 未破坏 B 却阻碍 C”这类并列陈述判为可拆。',
    '10. decomposeReason 必须引用 paperText 中的具体步骤或前提，不能只写“隐含”“可进一步拆解为”这类推测，不超过 120 字。',
    '11. recommended 是 candidates 中从 0 开始的索引。原子事实/定义仍可作为候选返回，但必须 decomposable=false。',
    '12. 有可拆候选时，recommended 必须指向 decomposable=true 的候选，并优先 kind=mechanism，其次 comparison，最后才考虑 claim。若目标只是对结果的单一断言、只需一条证据，即使看起来重要也不要推荐。',
    '13. 如果全部候选都不可拆，recommended 指向置信度最高的候选。',
    '14. 只能依据 paperText 抽取，不要编造材料没有的主张。',
  ].join('\n')
}
