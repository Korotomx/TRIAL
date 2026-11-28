import {
  applyVerdicts,
  buildJudgePayload,
  buildJudgeSystemPrompt,
  isVerbatimQuote,
  normalizeForMatch,
  parseJudgeOutput,
  type JudgeVerdict,
} from './verify.ts'
import { limiter, type LimitDeny } from './rateLimit.ts'

const NODE_TYPES = [
  'goal', 'claim', 'concept', 'skill', 'evidence',
  'definition', 'example', 'counterexample', 'question', 'external',
] as const
const EDGE_TYPES = [
  'requires', 'supports', 'contradicts', 'defines',
  'exemplifies', 'assumes', 'derives', 'precedes', 'thematic',
] as const
const STATUSES = [
  'structured', 'atomic_definition', 'atomic_fact', 'atomic_skill',
  'ill_structured', 'contested', 'insufficient_source', 'unknown',
] as const
const LENSES = ['argument', 'concept', 'method', 'chronology', 'theme', 'critique'] as const
const TARGET_TYPES = ['conclusion', 'method', 'concept', 'section'] as const
const TARGET_KINDS = ['mechanism', 'claim', 'comparison', 'definition', 'fact', 'phenomenon', 'question'] as const
const ATOMIC_KINDS: ReadonlySet<string> = new Set(['definition', 'fact'])
const EXPLICIT_DECOMPOSITION = /多步|步骤|阶段|→|先.{0,12}(?:再|然后)|首先.{0,12}然后|比较维度|判断标准|机制差异|多个前提|子判断/
const SPECULATIVE_DECOMPOSITION = /隐含|推测/
const NO_DECOMPOSABLE_NOTE = '材料目前更像事实陈述；补充机制/过程/因果段落，或自定义一个可拆的目标。'
const LENS_BY_TARGET_TYPE: Record<(typeof TARGET_TYPES)[number], string> = {
  conclusion: 'concept', method: 'method', concept: 'concept', section: 'argument',
}
const TYPE_BY_KIND: Record<(typeof TARGET_KINDS)[number], (typeof TARGET_TYPES)[number]> = {
  mechanism: 'concept', claim: 'conclusion', comparison: 'conclusion',
  definition: 'concept', fact: 'conclusion', phenomenon: 'conclusion', question: 'concept',
}

const MAX_BODY_CHARS = 900_000
const MAX_PAPER_CHARS = 400_000
const MAX_FIELD_CHARS = 1_000
const UPSTREAM_TIMEOUT_MS = 60_000
const JUDGE_TIMEOUT_MS = 20_000

const EXTERNAL_KINDS = ['paper', 'blog', 'textbook', 'docs'] as const
const EXTERNAL_TRUSTS = ['high', 'medium', 'low'] as const
const MAX_EXTERNAL_CHILDREN = 3
const MAX_EXTERNAL_TOTAL = 12
const MAX_EXTERNAL_DEPTH = 2
const MAX_EXTERNAL_REFS = 3
const LINK_TIMEOUT_MS = 3_000

const DEAD_END_EXTERNAL_STATUSES: ReadonlySet<string> = new Set([
  'atomic_definition', 'atomic_fact', 'atomic_skill', 'unknown', 'insufficient_source',
])

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

function isConfidence(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1
}

function includes<T extends string>(list: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (list as readonly string[]).includes(v)
}

interface FigureCaptionInput {
  id: string
  caption: string
}

type ExpandMode = 'children' | 'plan'

interface ExpandInput {
  target: string
  node: { id: string; title: string; oneLine: string; whyNeeded: string; type: string; status: string }
  lens: string
  mode: ExpandMode
  maxChildren: number
  paperText: string
  allowExternal: boolean
  externalUsed: number
  externalDepth: number
  figureCaptions: FigureCaptionInput[]
  focus?: string
}

function withinLimit(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= max
}

function parseExpandInput(raw: unknown): ExpandInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!isNonEmptyString(o.target) || o.target.length > 500) return null
  if (!includes(LENSES, o.lens)) return null
  const n = o.node
  if (typeof n !== 'object' || n === null) return null
  const node = n as Record<string, unknown>
  if (
    !isNonEmptyString(node.id) || !isNonEmptyString(node.title) ||
    !isNonEmptyString(node.oneLine) || !isNonEmptyString(node.whyNeeded) ||
    !includes(NODE_TYPES, node.type) || !includes(STATUSES, node.status)
  ) return null
  if (
    node.title.length > 200 || node.oneLine.length > MAX_FIELD_CHARS ||
    node.whyNeeded.length > MAX_FIELD_CHARS || node.id.length > 200
  ) return null
  if (!withinLimit(o.paperText, MAX_PAPER_CHARS)) return null
  let mode: ExpandMode = 'children'
  if (o.mode !== undefined) {
    if (o.mode !== 'children' && o.mode !== 'plan') return null
    mode = o.mode
  }
  let maxChildren = 3
  if (o.maxChildren !== undefined) {
    if (typeof o.maxChildren !== 'number' || !Number.isInteger(o.maxChildren) || o.maxChildren < 1 || o.maxChildren > 5) return null
    maxChildren = o.maxChildren
  }
  let allowExternal = true
  if (o.allowExternal !== undefined) {
    if (typeof o.allowExternal !== 'boolean') return null
    allowExternal = o.allowExternal
  }
  let externalUsed = 0
  if (o.externalUsed !== undefined) {
    if (typeof o.externalUsed !== 'number' || !Number.isInteger(o.externalUsed) || o.externalUsed < 0 || o.externalUsed > 10_000) return null
    externalUsed = o.externalUsed
  }
  let externalDepth = 0
  if (o.externalDepth !== undefined) {
    if (typeof o.externalDepth !== 'number' || !Number.isInteger(o.externalDepth) || o.externalDepth < 0 || o.externalDepth > 100) return null
    externalDepth = o.externalDepth
  }
  let focus: string | undefined
  if (o.focus !== undefined) {
    if (!isNonEmptyString(o.focus) || o.focus.length > 200) return null
    focus = o.focus.trim()
    if (focus.length === 0) return null
  }
  const figureCaptions: FigureCaptionInput[] = []
  if (o.figureCaptions !== undefined) {
    if (!Array.isArray(o.figureCaptions)) return null
    for (const raw of o.figureCaptions) {
      if (figureCaptions.length >= 12) break
      if (typeof raw !== 'object' || raw === null) continue
      const f = raw as Record<string, unknown>
      if (!isNonEmptyString(f.id) || f.id.length > 50) continue
      if (!isNonEmptyString(f.caption) || f.caption.length > 300) continue
      figureCaptions.push({ id: f.id, caption: f.caption })
    }
  }
  return {
    target: o.target,
    node: {
      id: node.id, title: node.title, oneLine: node.oneLine,
      whyNeeded: node.whyNeeded, type: node.type, status: node.status,
    },
    lens: o.lens,
    mode,
    maxChildren,
    paperText: o.paperText,
    allowExternal,
    externalUsed,
    externalDepth,
    figureCaptions,
    focus,
  }
}

const DECOMPOSITION_DOCTRINE = [
  '你是推导链设计者，不是摘要器。你的任务不是把主题分类，而是回答：要理解/推导出这个节点，必须先具备什么？',
  '前置的判定：拿掉它，目标的那一步就推不出来。只是相关、更基础的名词、背景信息都不算前置。',
  '一层给最小充分集（2–4 个），按推导顺序排列：第一个是最直接的前驱，后面的依次更靠下。',
  '节点粒度：10–20 分钟能学会的一个概念或一个操作。不要把一章当一个节点，也不要把一个符号当一个节点。',
  'oneLine 必须写「它在推导里做什么」（例：把相似度转成权重，才能加权求和），禁止「介绍 X / 了解 X / 学习 X」。',
  'whyNeeded 必须回答「拿掉它，哪一步推不出来」，不能只写「需要先学 X」。',
  '主链必须是一条链：A 需要 B、B 需要 C，而不是同一层的三个并列主题。',
  '语言统一用中文；专有名词保留英文原词（softmax、query、residual connection）。',
  '只依据 user 消息里的 paperText；quote 必须逐字连续摘录，并且直接支持 oneLine。绝不编造引文或把外部知识伪装成原文；没有原文依据但确实必需的前置，按当前模式的 external 规则处理。',
]

function buildPlanPrompt(focus?: string): string {
  const rules = [
    ...DECOMPOSITION_DOCTRINE,
    '只输出一个 JSON 对象，不要输出任何其他文字、解释或 Markdown 代码块。',
    '输出格式：{"status":"structured","nodes":[...],"stopReason":"..."}',
    'nodes 每项：{"key":"n1","parent":null,"title":"...","type":"concept","oneLine":"...","whyNeeded":"...","source":{"section":"...","quote":"..."},"confidence":0.8,"main":true}',
    '规则：',
    '1. parent=null 表示目标的直接前置；其他 parent 必须是本数组里已出现过的 key。禁止自引用和环。',
    '2. 第一层要列全目标的必要直接前置（通常 2–4 个），不能只挑一个。',
    '3. 总共 4–9 个节点；从目标往下至少 3 层、最多 4 层（直接前置算第 1 层）。',
    '4. main=true 标出主线：同层最多一个；主线必须从第一层的一个节点起，连续向下贯穿至少 3 层。',
    '5. 优先用原文节点：有 source.quote 的节点照常输出。',
    '6. 材料没有直接依据、但这是理解目标所必需的前置时，仍然输出该节点，并用 external 格式：external=true、source=null、sourceNote 写领域/概念（不写页码/DOI/作者），不要因为找不到引文就省略节点，也不要把外部内容伪装成原文。外部节点最多 3 个。',
    '7. 只有当目标本身已是原子事实/定义/技能，或材料与目标完全无关时才放弃：返回对应 status（atomic_* / ill_structured / insufficient_source / unknown），nodes 为空数组，并用 stopReason 说明。不要因为「原文没写」就返回 insufficient_source。',
    `8. 节点 type 取：${NODE_TYPES.filter((t) => t !== 'goal').join('/')}；status 只有结构化时才用 structured。`,
    '9. 所有字段保持精炼：oneLine / whyNeeded 各不超过 60 字，quote 只摘与 oneLine 最相关的一句；不要输出解释性文字，保证整个 JSON 不被截断。',
    '10. confidence 为 0 到 1 的小数。',
    ...(focus
      ? [`11. 学习者本次指定了关注点：${focus}。先直接回答这个关注点，再把回答所需但尚未出现的前置作为 nodes 输出；不要只给解释而不产出节点。主线围绕该关注点组织，但仍必须是理解当前节点的真实前置，不得为了迎合关注点而编造引文。`]
      : []),
  ]
  return rules.join('\n')
}

function buildSystemPrompt(
  mode: ExpandMode,
  maxChildren: number,
  allowExternal: boolean,
  focus?: string,
): string {
  if (mode === 'plan') return buildPlanPrompt(focus)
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
    '3. edges 的 from 用 "child-1"、"child-2"……按 children 数组顺序编号；to 固定为输入父节点的 id。',
    `4. 子节点 type 取值：${NODE_TYPES.filter((t) => t !== 'goal').join('/')}；前置依赖边用 requires。`,
    `5. 边 type 取值：${EDGE_TYPES.join('/')}。`,
    '6. 定义/事实/技能类节点 → status 用对应 atomic_*，children 与 edges 为空数组，stopReason 用一句话说明为什么到此为止。',
    `7. 主题太宽或目标模糊 → ill_structured，children 与 edges 为空数组；lenses 给 2-3 个最合适的视角，取值：${LENSES.join('/')}；questions 给 3 个帮用户收敛目标的问题，每条不超过 200 字。`,
    '8. 来源冲突或学界有争议 → contested，children 至少 2 个，edges 必须同时包含 type=supports 和 type=contradicts，分别表示支持/反对两支。',
    '9. 源文未覆盖 → insufficient_source；找不到依据 → unknown；两者 children 与 edges 均为空数组，stopReason 说明缺什么。',
    `10. children 给 2–${maxChildren} 个，按推导顺序排列：第一个是最直接的前驱，不能只给一个。`,
    '11. confidence 为 0 到 1 的小数；oneLine/whyNeeded/warrant 用中文，quote 保留论文原文语言。',
    '12. whyNeeded 必须回答「这个前置在整条推导里承担什么、为什么非它不可」，不能只写「需要先学 X」。',
    '13. 对常被当成任意设计选择的定义/函数（如 sigmoid、softmax），oneLine/whyNeeded 要写出约束它的条件（归一化、最小假设等），不要只给定义。',
    ...(focus
      ? [`14. 学习者本次指定了关注点：${focus}。children 必须围绕这个关注点组织，但仍然必须是理解当前节点的前置；不得为了迎合关注点而编造原文没有的内容。`]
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

function buildFramePrompt(): string {
  return [
    '你在为一个无法继续做「先修分解」的知识点补一个理解框架。',
    '只输出一个 JSON 对象，不要任何其他文字：{"children":[...],"edges":[...]}',
    '固定输出 3 个节点，依次回答：是什么、为什么（价值）、怎么实现/怎么运作。',
    '原文节点格式：{"title":"...","type":"definition","oneLine":"...","whyNeeded":"...","source":{"section":"...","quote":"..."},"confidence":0.8}',
    '外部节点格式：{"external":true,"source":null,"title":"...","type":"concept","oneLine":"...","whyNeeded":"...","sourceNote":"领域：概念","externalSources":[],"confidence":0.7}',
    '规则：',
    '1. 第 1 个是「是什么」（defines），第 2 个是「为什么/价值」（supports），第 3 个是「怎么实现/运作」（derives），一个都不能少。',
    '2. 这不是先修分解：edges 的 required 一律 false，type 只能是 defines/supports/derives，禁止 requires；warrant 必须写明「解释框架，不是必要条件」。',
    '3. oneLine 写它在三个问题里承担什么；whyNeeded 写缺了它哪块理解会断；各不超过 60 字。',
    '4. 有逐字引文就带 source.quote；没有就用 external 格式、sourceNote 写领域/概念，绝不编造。',
    '5. 语言中文，术语保留英文原词。',
  ].join('\n')
}

function buildForcedExternalPrompt(maxChildren: number): string {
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

interface RawChild {
  title: string
  type: string
  oneLine: string
  whyNeeded: string
  source: { section: string; quote: string }
  confidence: number
  micro?: MicroData
}

interface ExternalSourceInput {
  title: string
  url: string
  kind: string
  trust: string
  trustReason: string
  reachable?: boolean
  status?: number
  checkedAt?: string
}

interface MicroData {
  kind: 'figure' | 'svg' | 'template'
  figureId?: string
  caption: string
  bullets: string[]
  svg?: string
}

interface ValidatedChildBase {
  id: string
  modelIndex: number
  title: string
  type: string
  oneLine: string
  whyNeeded: string
  confidence: number
  micro?: MicroData
  /** plan 模式下模型标注的主线节点 */
  main?: boolean
  /** 解释框架节点（是什么/为什么/怎么实现），不按必要条件核验 */
  frame?: boolean
}

const MICRO_TYPES = new Set(['concept', 'skill', 'definition', 'evidence'])

function validateMicro(raw: unknown, input: ExpandInput): MicroData | null {
  if (typeof raw !== 'object' || raw === null) return null
  const m = raw as Record<string, unknown>
  if (m.kind !== 'figure' && m.kind !== 'svg' && m.kind !== 'template') return null
  if (!isNonEmptyString(m.caption) || m.caption.length > 200) return null
  if (!Array.isArray(m.bullets) || m.bullets.length < 2 || m.bullets.length > 3) return null
  const bullets: string[] = []
  for (const b of m.bullets) {
    if (!isNonEmptyString(b) || b.length > 80) return null
    bullets.push(b)
  }

  if (m.kind === 'figure') {
    if (!isNonEmptyString(m.figureId)) return null
    if (!input.figureCaptions.some((f) => f.id === m.figureId)) return null
    return { kind: 'figure', figureId: m.figureId, caption: m.caption, bullets }
  }

  if (m.kind === 'svg') {
    if (typeof m.svg !== 'string' || m.svg.length > 6_000) return null
    if (!m.svg.trimStart().startsWith('<svg') || !/\bviewBox\s*=/.test(m.svg)) return null
    if (/<script\b|<foreignObject\b|\bon[a-z]+\s*=|href\s*=\s*["']https?:|xlink:href/i.test(m.svg)) return null
    return { kind: 'svg', caption: m.caption, bullets, svg: m.svg }
  }

  return { kind: 'template', caption: m.caption, bullets }
}

interface ValidatedOriginal extends ValidatedChildBase {
  external?: false
  source: { section: string; quote: string }
}

interface ValidatedExternal extends ValidatedChildBase {
  external: true
  source: null
  sourceNote: string
  externalSources: ExternalSourceInput[]
  illustrative?: boolean
  verified: false
  support: 'unchecked'
}

type ValidatedChild = ValidatedOriginal | ValidatedExternal

function validateChild(raw: unknown, input: ExpandInput): RawChild | null {
  if (typeof raw !== 'object' || raw === null) return null
  const c = raw as Record<string, unknown>
  if (
    !isNonEmptyString(c.title) || !includes(NODE_TYPES, c.type) || c.type === 'goal' ||
    !isNonEmptyString(c.oneLine) || !isNonEmptyString(c.whyNeeded) || !isConfidence(c.confidence)
  ) return null
  const s = c.source
  if (typeof s !== 'object' || s === null) return null
  const src = s as Record<string, unknown>
  if (!isNonEmptyString(src.quote)) return null
  const micro = MICRO_TYPES.has(c.type) && c.micro !== undefined
    ? validateMicro(c.micro, input)
    : undefined
  return {
    title: c.title, type: c.type, oneLine: c.oneLine, whyNeeded: c.whyNeeded,
    source: { section: isNonEmptyString(src.section) ? src.section : '', quote: src.quote },
    confidence: c.confidence,
    ...(micro ? { micro } : {}),
  }
}

function isPrivateHost(rawHost: string): boolean {
  let host = rawHost.toLowerCase().replace(/^\[|\]$/g, '')
  // IPv4-mapped IPv6, e.g. [::ffff:169.254.169.254] (also normalizes to [::ffff:a9fe:a9fe]).
  const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) host = mapped[1]
  if (host.startsWith('::ffff:')) return true
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.local') || host.endsWith('.internal')) return true
  if (host === '::' || host === '::1' || host === '0.0.0.0') return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
  // Link-local (cloud metadata), CGNAT, benchmark, documentation, multicast/reserved.
  if (/^169\.254\./.test(host)) return true
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return true
  if (/^198\.(18|19)\./.test(host)) return true
  if (/^192\.0\.0\./.test(host)) return true
  if (/^198\.51\.100\./.test(host)) return true
  if (/^203\.0\.113\./.test(host)) return true
  if (/^(22[4-9]|23\d|24\d|25[0-5])\./.test(host)) return true
  if (/^(fc|fd|fe80)/.test(host)) return true
  return false
}

function isPublicHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 500) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  return !isPrivateHost(url.hostname)
}

function validateExternalRef(raw: unknown): ExternalSourceInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (!isNonEmptyString(r.title) || !isPublicHttpUrl(r.url)) return null
  if (!includes(EXTERNAL_KINDS, r.kind) || !includes(EXTERNAL_TRUSTS, r.trust)) return null
  if (!isNonEmptyString(r.trustReason)) return null
  return {
    title: r.title.slice(0, 200),
    url: r.url,
    kind: r.kind,
    trust: r.trust,
    trustReason: r.trustReason.slice(0, 200),
  }
}

function validateExternalChild(
  raw: unknown,
): { child: Omit<ValidatedExternal, 'id' | 'modelIndex'>; badRefs: number } | null {
  if (typeof raw !== 'object' || raw === null) return null
  const c = raw as Record<string, unknown>
  if (
    c.external !== true ||
    !isNonEmptyString(c.title) || !includes(NODE_TYPES, c.type) || c.type === 'goal' ||
    !isNonEmptyString(c.oneLine) || !isNonEmptyString(c.whyNeeded) ||
    !isConfidence(c.confidence) || !isNonEmptyString(c.sourceNote)
  ) return null
  const refs = Array.isArray(c.externalSources) ? c.externalSources : []
  const externalSources: ExternalSourceInput[] = []
  let badRefs = 0
  for (const ref of refs) {
    if (externalSources.length >= MAX_EXTERNAL_REFS) {
      badRefs += 1
      continue
    }
    const valid = validateExternalRef(ref)
    if (valid) externalSources.push(valid)
    else badRefs += 1
  }
  const sourceNote = c.sourceNote.slice(0, 200)
  const hasNumericExample = /\d/.test(
    `${c.title} ${c.oneLine} ${c.whyNeeded} ${sourceNote}`,
  )
  return {
    child: {
      external: true,
      source: null,
      title: c.title, type: c.type, oneLine: c.oneLine, whyNeeded: c.whyNeeded,
      confidence: c.confidence,
      sourceNote,
      externalSources,
      ...(c.illustrative === true || hasNumericExample ? { illustrative: true } : {}),
      verified: false,
      support: 'unchecked',
    },
    badRefs,
  }
}

interface ValidatedOutput {
  status: string
  children: ValidatedChild[]
  edges: { id: string; from: string; to: string; type: string; warrant: string; confidence: number; required: boolean }[]
  stopReason?: string
  lenses?: string[]
  questions?: string[]
  externalDropped: number
}

function collectChildren(
  rawChildren: unknown[],
  input: ExpandInput,
  allowOriginals: boolean,
): { children: ValidatedChild[]; externalDropped: number } {
  const children: ValidatedChild[] = []
  let originalCount = 0
  let externalCount = 0
  let externalDropped = 0
  const externalBlocked =
    !input.allowExternal ||
    input.externalUsed >= MAX_EXTERNAL_TOTAL ||
    input.externalDepth >= MAX_EXTERNAL_DEPTH

  for (let i = 0; i < rawChildren.length; i += 1) {
    const raw = rawChildren[i]
    if (typeof raw !== 'object' || raw === null) continue

    if ((raw as Record<string, unknown>).external === true) {
      if (externalBlocked || externalCount >= MAX_EXTERNAL_CHILDREN) {
        externalDropped += 1
        continue
      }
      const result = validateExternalChild(raw)
      if (!result) {
        externalDropped += 1
        continue
      }
      externalDropped += result.badRefs
      externalCount += 1
      children.push({
        ...result.child,
        id: `${input.node.id}-c${children.length + 1}`,
        modelIndex: i + 1,
      })
      continue
    }

    if (!allowOriginals || originalCount >= input.maxChildren) continue
    const child = validateChild(raw, input)
    if (!child) continue
    originalCount += 1
    children.push({
      ...child,
      external: false,
      id: `${input.node.id}-c${children.length + 1}`,
      modelIndex: i + 1,
    })
  }
  return { children, externalDropped }
}

function validateEdges(
  rawEdges: unknown[],
  input: ExpandInput,
  children: ValidatedChild[],
): ValidatedOutput['edges'] {
  const idByModelIndex = new Map(children.map((c) => [c.modelIndex, c.id]))
  const edges: ValidatedOutput['edges'] = []
  for (const rawEdge of rawEdges) {
    if (typeof rawEdge !== 'object' || rawEdge === null) continue
    const e = rawEdge as Record<string, unknown>
    if (
      !isNonEmptyString(e.from) || !isNonEmptyString(e.warrant) ||
      !includes(EDGE_TYPES, e.type) || !isConfidence(e.confidence) ||
      typeof e.required !== 'boolean' || e.to !== input.node.id
    ) continue
    const m = /^child-(\d+)$/.exec(e.from)
    if (!m) continue
    const fromId = idByModelIndex.get(Number(m[1]))
    if (!fromId) continue
    edges.push({
      id: `${input.node.id}-e${edges.length + 1}`,
      from: fromId, to: input.node.id, type: e.type,
      warrant: e.warrant, confidence: e.confidence, required: e.required,
    })
  }
  return edges
}

function validateModelOutput(raw: unknown, input: ExpandInput): ValidatedOutput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!includes(STATUSES, o.status)) return null
  if (!Array.isArray(o.children) || !Array.isArray(o.edges)) return null

  if (o.status !== 'structured' && o.status !== 'contested') {
    const out: ValidatedOutput = { status: o.status, children: [], edges: [], externalDropped: 0 }
    if (o.status === 'ill_structured') {
      if (Array.isArray(o.lenses)) {
        const lenses: string[] = []
        for (const v of o.lenses) {
          if (includes(LENSES, v) && !lenses.includes(v)) lenses.push(v)
          if (lenses.length >= 3) break
        }
        if (lenses.length > 0) out.lenses = lenses
      }
      if (Array.isArray(o.questions)) {
        const questions: string[] = []
        for (const v of o.questions) {
          if (isNonEmptyString(v)) questions.push(v.slice(0, 200))
          if (questions.length >= 3) break
        }
        if (questions.length > 0) out.questions = questions
      }
    } else if (isNonEmptyString(o.stopReason)) {
      out.stopReason = o.stopReason.slice(0, 300)
    }
    if (DEAD_END_EXTERNAL_STATUSES.has(o.status)) {
      const collected = collectChildren(o.children, input, false)
      out.children = collected.children
      out.externalDropped = collected.externalDropped
      out.edges = validateEdges(o.edges, input, collected.children)
    }
    return out
  }

  const collected = collectChildren(o.children, input, true)
  return {
    status: o.status,
    children: collected.children,
    edges: validateEdges(o.edges, input, collected.children),
    externalDropped: collected.externalDropped,
  }
}

/**
 * Plan mode: the model returns a flat mini-tree (key/parent) covering all first-layer
 * prerequisites and a ≥3-level main chain. Convert it to the existing children+edges
 * shape so validation and verification can be reused unchanged.
 */
function validatePlanOutput(raw: unknown, input: ExpandInput): ValidatedOutput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!includes(STATUSES, o.status)) return null
  if (!Array.isArray(o.nodes)) return null

  if (o.status !== 'structured' && o.status !== 'contested') {
    return {
      status: o.status,
      children: [],
      edges: [],
      externalDropped: 0,
      ...(isNonEmptyString(o.stopReason) ? { stopReason: o.stopReason.slice(0, 300) } : {}),
    }
  }

  const nodes: Array<{ key: string; parent: string | null; main: boolean; child: ValidatedChild }> = []
  const seen = new Set<string>()
  let externalCount = 0
  for (const rawNode of o.nodes.slice(0, 12)) {
    if (typeof rawNode !== 'object' || rawNode === null) continue
    const n = rawNode as Record<string, unknown>
    if (!isNonEmptyString(n.key)) continue
    const key = n.key.trim()
    if (key.length > 20 || seen.has(key)) continue
    let parent: string | null = null
    if (n.parent !== null && n.parent !== undefined) {
      if (!isNonEmptyString(n.parent)) continue
      parent = n.parent.trim()
    }
    let child: ValidatedChild | null = null
    if (n.external === true) {
      if (!input.allowExternal || externalCount >= MAX_EXTERNAL_CHILDREN) continue
      const external = validateExternalChild(n)
      if (!external) continue
      externalCount += 1
      child = { ...external.child, external: true, id: '', modelIndex: 0 }
    } else {
      const original = validateChild(n, input)
      if (!original) continue
      child = { ...original, external: false, id: '', modelIndex: 0 }
    }
    seen.add(key)
    nodes.push({ key, parent, main: n.main === true, child })
  }

  if (nodes.length === 0) {
    return { status: 'insufficient_source', children: [], edges: [], externalDropped: 0 }
  }

  const byKey = new Map(nodes.map((n) => [n.key, n]))
  let kept = nodes.filter((n) => n.parent === null || byKey.has(n.parent))
  let pruned = true
  while (pruned) {
    pruned = false
    const keptKeys = new Set(kept.map((n) => n.key))
    const next = kept.filter((n) => n.parent === null || keptKeys.has(n.parent))
    if (next.length !== kept.length) {
      kept = next
      pruned = true
    }
  }
  if (kept.length === 0) {
    return { status: 'insufficient_source', children: [], edges: [], externalDropped: 0 }
  }

  for (const node of kept) {
    let cursor: string | null = node.parent
    let steps = 0
    while (cursor) {
      if (cursor === node.key) return null
      const parent = byKey.get(cursor)
      cursor = parent ? parent.parent : null
      steps += 1
      if (steps > 12) return null
    }
  }

  const idByKey = new Map<string, string>()
  kept.forEach((n, i) => idByKey.set(n.key, `${input.node.id}-c${i + 1}`))

  const children: ValidatedChild[] = kept.map((n, i) => ({
    ...n.child,
    id: idByKey.get(n.key) as string,
    modelIndex: i + 1,
    ...(n.main ? { main: true } : {}),
  }))

  const edges: ValidatedOutput['edges'] = kept.map((n, i) => ({
    id: `${input.node.id}-e${i + 1}`,
    from: idByKey.get(n.key) as string,
    to: n.parent === null ? input.node.id : (idByKey.get(n.parent) as string),
    type: 'requires',
    warrant: n.child.whyNeeded,
    confidence: n.child.confidence,
    required: true,
  }))

  return { status: o.status, children, edges, externalDropped: 0 }
}

function shouldForceExternal(input: ExpandInput, result: ValidatedOutput): boolean {
  return (
    input.allowExternal &&
    result.children.length === 0 &&
    result.status !== 'ill_structured' &&
    DEAD_END_EXTERNAL_STATUSES.has(result.status)
  )
}

interface ForcedExternalOutcome {
  result: ValidatedOutput | null
  fallback?: 'empty'
}

function expandContext(input: ExpandInput): string {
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

function targetsContext(text: string): string {
  const limit = 60_000
  if (text.length <= limit) return text
  return `${text.slice(0, 40_000)}\n\n[...]\n\n${text.slice(-20_000)}`
}

function forcedExternalContext(input: ExpandInput): string {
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

function validateFrameOutput(
  raw: unknown,
  input: ExpandInput,
): { children: ValidatedChild[]; edges: ValidatedOutput['edges'] } | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.children)) return null
  const kinds = ['defines', 'supports', 'derives'] as const
  const labels = ['是什么', '为什么', '怎么实现'] as const
  const children: ValidatedChild[] = []
  for (const rawChild of o.children.slice(0, 3)) {
    if (typeof rawChild !== 'object' || rawChild === null) continue
    const c = rawChild as Record<string, unknown>
    if (c.external === true) {
      if (!input.allowExternal) continue
      const external = validateExternalChild(c)
      if (!external) continue
      children.push({
        ...external.child,
        external: true,
        frame: true,
        id: `${input.node.id}-f${children.length + 1}`,
        modelIndex: children.length + 1,
      })
    } else {
      const original = validateChild(c, input)
      if (!original) continue
      if (!isVerbatimQuote(original.source.quote, input.paperText)) {
        // The quote cannot back this frame node; keep the explanation as
        // clearly-labelled external knowledge instead of dropping it.
        if (!input.allowExternal) continue
        children.push({
          title: original.title,
          type: original.type,
          oneLine: original.oneLine,
          whyNeeded: original.whyNeeded,
          confidence: original.confidence,
          external: true,
          frame: true,
          source: null,
          sourceNote: `外部知识：${original.title}`.slice(0, 200),
          externalSources: [],
          verified: false,
          support: 'unchecked',
          id: `${input.node.id}-f${children.length + 1}`,
          modelIndex: children.length + 1,
        })
      } else {
        children.push({
          ...original,
          external: false,
          frame: true,
          source: original.source,
          id: `${input.node.id}-f${children.length + 1}`,
          modelIndex: children.length + 1,
        })
      }
    }
  }
  if (children.length === 0) return null
  const edges = children.map((child, index) => ({
    id: `${input.node.id}-fe${index + 1}`,
    from: child.id,
    to: input.node.id,
    type: kinds[Math.min(index, kinds.length - 1)],
    warrant: `解释框架：说明「${input.node.title}」的${labels[Math.min(index, labels.length - 1)]}，不是必要条件`,
    confidence: Math.max(0.5, child.confidence),
    required: false,
  }))
  return { children, edges }
}

async function tryFrame(
  input: ExpandInput,
  baseUrl: string, apiKey: string, model: string,
): Promise<{ children: ValidatedChild[]; edges: ValidatedOutput['edges'] } | null> {
  const systemPrompt = buildFramePrompt()
  const userPayload = JSON.stringify({
    target: input.target,
    node: input.node,
    lens: input.lens,
    allowExternal: input.allowExternal,
    paperText: forcedExternalContext(input).slice(0, 4_000),
  })

  let upstream: Response
  try {
    upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, userPayload, true, 0.3)
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, userPayload, false, 0.3)
    }
  } catch (err) {
    console.error('frame_fetch_failed', err instanceof Error ? err.name : 'unknown')
    return null
  }
  if (!upstream.ok) {
    console.error('frame_http_status', upstream.status)
    return null
  }
  const content = await readLlmContent(upstream)
  const parsed = content === null ? null : parseJsonLoose(content)
  if (parsed === null) return null
  return validateFrameOutput(parsed, input)
}

async function tryForcedExternal(
  input: ExpandInput,
  baseUrl: string, apiKey: string, model: string,
): Promise<ForcedExternalOutcome> {
  const systemPrompt = buildForcedExternalPrompt(input.maxChildren)
  const userPayload = JSON.stringify({
    target: input.target, node: input.node, lens: input.lens,
    maxChildren: input.maxChildren,
    allowExternal: input.allowExternal,
    externalUsed: input.externalUsed,
    externalDepth: input.externalDepth,
    forceExternal: true,
    paperText: forcedExternalContext(input),
  })

  let upstream: Response
  try {
    upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, userPayload, true, 0.4)
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, userPayload, false, 0.4)
    }
  } catch (err) {
    console.error('forced_external_fetch_failed', err instanceof Error ? err.name : 'unknown')
    return { result: null }
  }
  if (!upstream.ok) {
    console.error('forced_external_http_status', upstream.status)
    return { result: null }
  }

  let parsed: unknown = null
  try {
    const data = await upstream.json() as { choices?: { message?: { content?: unknown } }[] }
    const content = data.choices?.[0]?.message?.content
    if (typeof content === 'string') {
      parsed = parseJsonLoose(content)
    }
  } catch {
    parsed = null
  }
  const validated = parsed === null ? null : validateModelOutput(parsed, input)
  if (!validated) return { result: null, fallback: 'empty' }

  const externals = validated.children.filter(
    (c): c is ValidatedExternal => c.external === true,
  )
  if (externals.length === 0) return { result: null, fallback: 'empty' }

  const childIds = new Set(externals.map((c) => c.id))
  const edges = validated.edges.filter((e) => childIds.has(e.from))
  const edgeSources = new Set(edges.map((e) => e.from))
  const atomic = input.node.status.startsWith('atomic_')
  for (const child of externals) {
    if (edgeSources.has(child.id)) continue
    const edgeType = atomic
      ? (input.node.status === 'atomic_skill' || child.type === 'example'
          ? 'exemplifies'
          : 'supports')
      : 'requires'
    edges.push({
      id: `${input.node.id}-force-e${edges.length + 1}`,
      from: child.id,
      to: input.node.id,
      type: edgeType,
      warrant: atomic
        ? `外部${edgeType === 'exemplifies' ? '示例' : '解释'}帮助理解「${input.node.title}」`
        : `「${child.title}」是理解「${input.node.title}」的必要外部前置`,
      confidence: 0.6,
      required: !atomic,
    })
  }

  return {
    result: {
      status: validated.status,
      children: externals,
      edges,
      ...(validated.stopReason !== undefined ? { stopReason: validated.stopReason } : {}),
      externalDropped: validated.externalDropped + (validated.children.length - externals.length),
    },
  }
}

function mergeForcedExternal(
  first: ValidatedOutput,
  forced: ValidatedOutput,
): { result: ValidatedOutput; externalOnly: boolean } {
  const atomic = first.status.startsWith('atomic_')
  const stopReason = first.stopReason ?? forced.stopReason
  return {
    result: {
      status: atomic ? first.status : 'structured',
      children: forced.children,
      edges: forced.edges,
      ...(stopReason !== undefined ? { stopReason } : {}),
      externalDropped: first.externalDropped + forced.externalDropped,
    },
    externalOnly: !atomic,
  }
}

interface VerificationSummary {
  checked: number
  substringDropped: number
  semanticDropped: number
  partial: number
  unchecked: number
  external: number
  externalRefs: number
  externalDropped: number
}

async function judgeQuotes(
  baseUrl: string, apiKey: string, model: string,
  children: ValidatedOriginal[],
): Promise<Map<string, JudgeVerdict> | null> {
  const ids = children.map((c) => c.id)
  const systemPrompt = buildJudgeSystemPrompt()
  const payload = buildJudgePayload(children.map((c) => ({
    id: c.id, oneLine: c.oneLine, quote: c.source.quote,
  })))

  const judgeModel = Deno.env.get('LLM_JUDGE_MODEL')?.trim() || model
  try {
    let upstream = await callLlm(baseUrl, apiKey, judgeModel, systemPrompt, payload, true, 0, JUDGE_TIMEOUT_MS)
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      upstream = await callLlm(baseUrl, apiKey, judgeModel, systemPrompt, payload, false, 0, JUDGE_TIMEOUT_MS)
    }
    if (!upstream.ok) {
      console.error('verify_http_status', upstream.status)
      return null
    }
    const data = await upstream.json() as { choices?: { message?: { content?: unknown } }[] }
    const content = data.choices?.[0]?.message?.content
    if (typeof content !== 'string') return null
    const parsed = parseJsonLoose(content)
    const verdicts = parseJudgeOutput(parsed, ids)
    return verdicts.size > 0 ? verdicts : null
  } catch (err) {
    console.error('verify_failed', err instanceof Error ? err.name : 'unknown')
    return null
  }
}

interface LinkCheckResult {
  reachable: boolean
  status?: number
  checkedAt: string
}

function discardBody(res: Response): void {
  try {
    void res.body?.cancel()
  } catch {
    // body already consumed or empty
  }
}

/** HEAD first; retry GET on 403/405/network error. Never throws. */
async function checkLink(url: string): Promise<LinkCheckResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LINK_TIMEOUT_MS)
  const checkedAt = new Date().toISOString()
  // Never follow redirects: a public URL could redirect to link-local metadata.
  const init = { redirect: 'manual' as const, signal: controller.signal }
  try {
    let head: Response | null = null
    try {
      head = await fetch(url, { ...init, method: 'HEAD' })
      discardBody(head)
    } catch {
      head = null
    }
    if (head && head.status < 400) {
      return { reachable: true, status: head.status, checkedAt }
    }
    if (head && head.status !== 403 && head.status !== 405) {
      return { reachable: false, status: head.status, checkedAt }
    }
    try {
      const get = await fetch(url, { ...init, method: 'GET' })
      discardBody(get)
      return { reachable: get.status < 400, status: get.status, checkedAt }
    } catch {
      return head
        ? { reachable: false, status: head.status, checkedAt }
        : { reachable: false, checkedAt }
    }
  } finally {
    clearTimeout(timer)
  }
}

async function attachLinkChecks(children: ValidatedExternal[]): Promise<void> {
  const tasks: Promise<void>[] = []
  for (const child of children) {
    for (const ref of child.externalSources) {
      tasks.push(checkLink(ref.url).then((result) => {
        ref.reachable = result.reachable
        if (result.status !== undefined) ref.status = result.status
        ref.checkedAt = result.checkedAt
      }))
    }
  }
  if (tasks.length > 0) await Promise.all(tasks)
}

/** Two-pass citation check for original children; external children skip verification. */
async function verifyExpansion(
  result: ValidatedOutput,
  input: ExpandInput,
  baseUrl: string, apiKey: string, model: string,
): Promise<ValidatedOutput & { verification: VerificationSummary }> {
  const externals = result.children.filter((c): c is ValidatedExternal => c.external === true)
  await attachLinkChecks(externals)

  const externalCounters = {
    external: externals.length,
    externalRefs: externals.reduce((n, c) => n + c.externalSources.length, 0),
    externalDropped: result.externalDropped,
  }
  const frameChildren = result.children.filter((c) => c.frame === true)
  const originals = result.children.filter(
    (c): c is ValidatedOriginal => c.external !== true && c.frame !== true,
  )
  const checked = originals.length
  const finish = (
    children: ValidatedChild[],
    edges: ValidatedOutput['edges'],
    status: string,
    counters: Omit<VerificationSummary, 'external' | 'externalRefs' | 'externalDropped'>,
  ) => ({
    status,
    children,
    edges,
    ...(result.stopReason !== undefined ? { stopReason: result.stopReason } : {}),
    ...(result.lenses ? { lenses: result.lenses } : {}),
    ...(result.questions ? { questions: result.questions } : {}),
    externalDropped: result.externalDropped,
    verification: { ...counters, ...externalCounters },
  })

  const prunePlan = (
    children: ValidatedChild[],
    edges: ValidatedOutput['edges'],
    originalEdges: ValidatedOutput['edges'],
  ): { children: ValidatedChild[]; edges: ValidatedOutput['edges'] } => {
    if (input.mode !== 'plan') return { children, edges }
    // Reattach survivors to their nearest surviving ancestor instead of
    // deleting the whole subtree when an intermediate node fails verification.
    const kept = new Set(children.map((c) => c.id))
    const parentById = new Map<string, string>()
    const edgeByChild = new Map<string, ValidatedOutput['edges'][number]>()
    const currentEdgeByChild = new Map<string, ValidatedOutput['edges'][number]>()
    for (const edge of originalEdges) {
      if (!parentById.has(edge.from)) parentById.set(edge.from, edge.to)
      if (!edgeByChild.has(edge.from)) edgeByChild.set(edge.from, edge)
    }
    for (const edge of edges) {
      if (!currentEdgeByChild.has(edge.from)) currentEdgeByChild.set(edge.from, edge)
    }
    const rebuilt = children.map((child, index) => {
      let parent = parentById.get(child.id)
      let steps = 0
      while (
        parent !== undefined &&
        parent !== input.node.id &&
        !kept.has(parent) &&
        steps < 12
      ) {
        parent = parentById.get(parent)
        steps += 1
      }
      const to =
        parent !== undefined && (parent === input.node.id || kept.has(parent))
          ? parent
          : input.node.id
      const base = edgeByChild.get(child.id) ?? currentEdgeByChild.get(child.id)
      return {
        id: `${input.node.id}-e${index + 1}`,
        from: child.id,
        to,
        type: base?.type ?? 'requires',
        warrant: base?.warrant ?? child.whyNeeded,
        confidence: base?.confidence ?? child.confidence,
        required: base?.required ?? true,
      }
    })
    return { children, edges: rebuilt }
  }

  if (checked === 0) {
    const pruned = prunePlan(result.children, result.edges, result.edges)
    const status = result.status === 'structured' || result.status === 'contested'
      ? (pruned.children.length > 0 ? result.status : 'insufficient_source')
      : result.status
    return finish(pruned.children, pruned.edges, status, {
      checked: 0, substringDropped: 0, semanticDropped: 0, partial: 0, unchecked: 0,
    })
  }

  const anchored = originals.filter((c) => isVerbatimQuote(c.source.quote, input.paperText))
  const substringDropped = checked - anchored.length
  const verdicts = anchored.length > 0
    ? await judgeQuotes(baseUrl, apiKey, model, anchored)
    : null
  const applied = applyVerdicts(anchored, verdicts)

  const appliedById = new Map(applied.children.map((c) => [c.id, c]))
  const keptIds = new Set<string>([
    ...applied.children.map((c) => c.id),
    ...externals.map((c) => c.id),
    ...frameChildren.map((c) => c.id),
  ])
  const children = result.children
    .filter((c) => keptIds.has(c.id))
    .map((c) => (c.external === true || c.frame === true ? c : appliedById.get(c.id)))
    .filter((c): c is ValidatedChild => c !== undefined)
  const edges = result.edges.filter(
    (e) => keptIds.has(e.from) && (e.to === input.node.id || keptIds.has(e.to)),
  )

  // In plan mode a dropped node can orphan its descendants. Reattach every
  // survivor to its nearest surviving ancestor instead of deleting subtrees.
  const pruned = prunePlan(children, edges, result.edges)
  const finalChildren = pruned.children
  const finalEdges = pruned.edges

  const status = result.status === 'structured' || result.status === 'contested'
    ? (finalChildren.length > 0 ? result.status : 'insufficient_source')
    : result.status

  return finish(finalChildren, finalEdges, status, {
    checked,
    substringDropped,
    semanticDropped: applied.semanticDropped,
    partial: applied.partial,
    unchecked: applied.unchecked,
  })
}

async function callLlm(
  baseUrl: string, apiKey: string, model: string,
  systemPrompt: string, userPayload: string, useJsonMode: boolean, temperature = 0.2,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
): Promise<Response> {
  const body: Record<string, unknown> = {
    model,
    temperature,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPayload },
    ],
  }
  if (useJsonMode) body.response_format = { type: 'json_object' }
  return fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
}

function parseJsonLoose(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

async function readLlmContent(upstream: Response): Promise<string | null> {
  try {
    const data = await upstream.json() as { choices?: { message?: { content?: unknown } }[] }
    const content = data.choices?.[0]?.message?.content
    return typeof content === 'string' ? content : null
  } catch {
    return null
  }
}

function limitedResponse(decision: LimitDeny, headers: Record<string, string>): Response {
  return Response.json(
    { ok: false, error: decision.reason },
    { status: 429, headers: { ...headers, 'Retry-After': String(decision.retryAfter) } },
  )
}

async function handleExpand(request: Request, headers: Record<string, string>): Promise<Response> {
  const gate = limiter.checkRequest('expand', request)
  if (!gate.ok) return limitedResponse(gate, headers)
  try {
    return await expandWithLimits(request, headers)
  } finally {
    gate.release()
  }
}

async function expandWithLimits(request: Request, headers: Record<string, string>): Promise<Response> {
  const apiKey = Deno.env.get('LLM_API_KEY')
  const baseUrl = Deno.env.get('LLM_BASE_URL')
  const model = Deno.env.get('LLM_MODEL')
  if (!apiKey || !baseUrl || !model) {
    return Response.json({ ok: false, error: 'service_not_configured' }, { status: 503, headers })
  }

  let input: ExpandInput | null = null
  try {
    const text = await request.text()
    if (text.length <= MAX_BODY_CHARS) input = parseExpandInput(JSON.parse(text))
  } catch {
    input = null
  }
  if (!input) {
    return Response.json({ ok: false, error: 'invalid_input' }, { status: 400, headers })
  }

  const systemPrompt = buildSystemPrompt(input.mode, input.maxChildren, input.allowExternal, input.focus)
  const userPayload = JSON.stringify({
    target: input.target, node: input.node, lens: input.lens,
    maxChildren: input.maxChildren,
    allowExternal: input.allowExternal,
    externalUsed: input.externalUsed,
    externalDepth: input.externalDepth,
    figureCaptions: input.figureCaptions,
    focus: input.focus,
    paperText: expandContext(input),
  })

  let upstream: Response
  try {
    upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, userPayload, true)
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, userPayload, false)
    }
  } catch (err) {
    console.error('llm_fetch_failed', err instanceof Error ? err.name : 'unknown')
    return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  }
  if (!upstream.ok) {
    console.error('llm_http_status', upstream.status)
    return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  }

  let content = await readLlmContent(upstream)
  let parsed = content === null ? null : parseJsonLoose(content)

  // One repair attempt: ask again for a bare JSON object.
  if (parsed === null) {
    try {
      const retry = await callLlm(
        baseUrl, apiKey, model,
        `${systemPrompt}\n上一次输出不是合法 JSON。这次只输出一个合法 JSON 对象，不要 Markdown、不要解释。`,
        userPayload, true, 0,
      )
      if (retry.ok) {
        content = await readLlmContent(retry)
        parsed = content === null ? null : parseJsonLoose(content)
      }
    } catch {
      // keep parsed = null, handled below
    }
  }
  let result = parsed === null
    ? null
    : input.mode === 'plan'
      ? validatePlanOutput(parsed, input)
      : validateModelOutput(parsed, input)
  // Plan-mode fallback: if the model answered in the children shape, accept it.
  if (!result && parsed !== null && input.mode === 'plan') {
    result = validateModelOutput(parsed, input)
  }
  if (!result) {
    return Response.json({ ok: false, error: 'invalid_json' }, { status: 400, headers })
  }

  let externalOnly = false
  let externalFallback: 'empty' | undefined

  // No prerequisite split: grow an explanation frame (what / why / how)
  // before falling back to a single external example.
  if (
    result.children.length === 0 &&
    DEAD_END_EXTERNAL_STATUSES.has(result.status)
  ) {
    const frame = await tryFrame(input, baseUrl, apiKey, model)
    if (frame) {
      result = { ...result, children: frame.children, edges: frame.edges }
    }
  }

  if (shouldForceExternal(input, result)) {
    const forced = await tryForcedExternal(input, baseUrl, apiKey, model)
    if (forced.result) {
      const merged = mergeForcedExternal(result, forced.result)
      result = merged.result
      externalOnly = merged.externalOnly
    } else if (forced.fallback) {
      externalFallback = forced.fallback
    }
  }

  const verified = await verifyExpansion(result, input, baseUrl, apiKey, model)
  return Response.json({
    ok: true,
    parentId: input.node.id,
    ...verified,
    ...(externalOnly ? { externalOnly: true } : {}),
    ...(externalFallback ? { externalFallback } : {}),
  }, { headers })
}

interface FigureRef {
  id: string
  url: string
  caption: string
}

const MAX_FIGURES = 12
const FIGURE_TIMEOUT_MS = 8_000
const FIGURE_CACHE_TTL_MS = 10 * 60 * 1000
const figureCache = new Map<string, { at: number; figures: FigureRef[] }>()

function extractArxivId(rawUrl: unknown, rawId: unknown): string | null {
  const candidate = isNonEmptyString(rawId)
    ? rawId.trim()
    : isNonEmptyString(rawUrl)
      ? rawUrl.trim()
      : ''
  if (!candidate) return null

  const idPattern = /(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/i
  const match = idPattern.exec(candidate)
  if (!match) return null

  if (isNonEmptyString(rawUrl)) {
    try {
      const url = new URL(rawUrl.trim())
      const host = url.hostname.toLowerCase()
      if (host !== 'arxiv.org' && host !== 'www.arxiv.org' && host !== 'ar5iv.labs.arxiv.org') {
        return null
      }
    } catch {
      return null
    }
  }

  return match[1]
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  }
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (_, name: string) => named[name.toLowerCase()] ?? `&${name};`)
}

function cleanCaption(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600)
}

function parseArxivFigures(html: string, baseUrl: string): FigureRef[] {
  const figures: FigureRef[] = []
  const seen = new Set<string>()
  const figureRe = /<figure\b[^>]*>([\s\S]*?)<\/figure>/gi
  let match: RegExpExecArray | null

  while ((match = figureRe.exec(html)) !== null && figures.length < MAX_FIGURES) {
    const block = match[1]
    const img = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>/i.exec(block)
    if (!img) continue
    const rawSrc = decodeHtmlEntities(img[1].trim())
    if (!rawSrc || rawSrc.startsWith('data:')) continue
    if (/logo|icon|badge|avatar|spinner/i.test(rawSrc)) continue

    let url: string
    try {
      url = new URL(rawSrc, baseUrl).toString()
    } catch {
      continue
    }
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
    if (/\.svg($|\?)/i.test(url)) continue

    const cap = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(block)
    const caption = cap ? cleanCaption(cap[1]) : ''
    seen.add(url)
    figures.push({ id: `fig-${figures.length + 1}`, url, caption })
  }

  return figures
}

async function fetchArxivFigures(arxivId: string): Promise<FigureRef[]> {
  const now = Date.now()
  const cached = figureCache.get(arxivId)
  if (cached && now - cached.at < FIGURE_CACHE_TTL_MS) return cached.figures

  const urls = [
    `https://arxiv.org/html/${arxivId}`,
    `https://ar5iv.labs.arxiv.org/html/${arxivId}`,
  ]
  for (const url of urls) {
    let response: Response
    try {
      response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PrereqBot/0.1; +https://prereq-graph-za77za4aexl.qoder.zone/)',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(FIGURE_TIMEOUT_MS),
      })
    } catch {
      continue
    }
    if (!response.ok) continue
    const html = await response.text()
    const figures = parseArxivFigures(html, url)
    if (figures.length > 0) {
      figureCache.set(arxivId, { at: now, figures })
      return figures
    }
  }
  figureCache.set(arxivId, { at: now, figures: [] })
  return []
}

async function handleFigures(request: Request, headers: Record<string, string>): Promise<Response> {
  const gate = limiter.checkRequest('figures', request)
  if (!gate.ok) return limitedResponse(gate, headers)
  try {
    return await fetchFiguresResponse(request, headers)
  } finally {
    gate.release()
  }
}

async function fetchFiguresResponse(request: Request, headers: Record<string, string>): Promise<Response> {
  let body: Record<string, unknown> | null = null
  try {
    const text = await request.text()
    if (text.length <= 4_000) body = JSON.parse(text) as Record<string, unknown>
  } catch {
    body = null
  }
  if (!body) {
    return Response.json({ ok: false, error: 'invalid_input' }, { status: 400, headers })
  }

  const arxivId = extractArxivId(body.arxivUrl, body.arxivId)
  if (!arxivId) {
    return Response.json({ ok: false, error: 'invalid_input' }, { status: 400, headers })
  }

  const figures = await fetchArxivFigures(arxivId)
  return Response.json({ ok: true, arxivId, figures }, { headers })
}

function buildTargetsSystemPrompt(): string {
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
    '11. 推荐目标必须是 decomposable=true 的机制、过程、对比或论证；不要把单一事实、定义、现象描述推荐为 target。原子事实/定义仍可作为候选返回，但必须 decomposable=false。',
    '12. recommended 必须指向 decomposable=true 的候选，并优先 kind=mechanism，其次 comparison，最后才考虑 claim。若目标只是对结果的单一断言、只需一条证据，即使看起来重要也不要推荐。',
    '13. 如果全部候选都不可拆，recommended=-1，并返回 note：「材料目前更像事实陈述；补充机制/过程/因果段落，或自定义一个可拆的目标。」',
    '14. 只能依据 paperText 抽取，不要编造材料没有的主张。',
  ].join('\n')
}

interface TargetCandidate {
  title: string
  gloss: string
  type: string
  kind: (typeof TARGET_KINDS)[number]
  decomposable: boolean
  decomposeReason: string
  reason: string
  confidence: number
  lens: string
}

interface TargetsOutput {
  candidates: TargetCandidate[]
  recommended: number
  note?: string
}

const CLAIM_KEYWORDS = /替代|优于|可以|能够|无需|不再/
const DEFINITIONAL_ZH = /是一种|是一个|指的是|定义为|被定义为|^[^，。]{0,30}是[^，。]{0,10}架构/
const DEFINITIONAL_EN = /refers to|is defined as|is an? [a-z]+ architecture/i

/** Definitional titles ("X 是一种……架构") are not arguable goal claims. */
function isDefinitionalTitle(title: string): boolean {
  if (CLAIM_KEYWORDS.test(title)) return false
  return DEFINITIONAL_ZH.test(title) || DEFINITIONAL_EN.test(title)
}

function validateTargetsOutput(raw: unknown): TargetsOutput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.candidates)) return null

  const candidates: TargetCandidate[] = []
  const seenTitles = new Set<string>()
  for (const rawCandidate of o.candidates) {
    if (candidates.length >= 3) break
    if (typeof rawCandidate !== 'object' || rawCandidate === null) continue
    const c = rawCandidate as Record<string, unknown>
    if (
      !isNonEmptyString(c.title) || c.title.length > 200 ||
      !includes(TARGET_KINDS, c.kind) ||
      typeof c.decomposable !== 'boolean' ||
      !isNonEmptyString(c.decomposeReason) ||
      !isNonEmptyString(c.reason) || c.reason.length > 300 ||
      !isConfidence(c.confidence)
    ) continue
    const type = includes(TARGET_TYPES, c.type) ? c.type : TYPE_BY_KIND[c.kind]
    const key = normalizeForMatch(c.title)
    if (seenTitles.has(key)) continue
    seenTitles.add(key)
    const gloss = isNonEmptyString(c.gloss)
      ? c.gloss.slice(0, 120)
      : c.reason.slice(0, 80)
    const explicitDecomposition =
      EXPLICIT_DECOMPOSITION.test(c.decomposeReason) &&
      !SPECULATIVE_DECOMPOSITION.test(c.decomposeReason)
    const decomposable = ATOMIC_KINDS.has(c.kind)
      ? false
      : c.decomposable && explicitDecomposition
    candidates.push({
      title: c.title, gloss, type, kind: c.kind,
      decomposable, decomposeReason: c.decomposeReason.slice(0, 120),
      reason: c.reason, confidence: c.confidence,
      lens: LENS_BY_TARGET_TYPE[type],
    })
  }
  if (candidates.length === 0) return null

  const requested = typeof o.recommended === 'number' && Number.isInteger(o.recommended) &&
    o.recommended >= 0 && o.recommended < candidates.length
    ? o.recommended
    : -1
  let recommended = requested >= 0 && candidates[requested].decomposable
    ? requested
    : candidates.findIndex((c) => c.decomposable)

  if (recommended >= 0) {
    const rec = candidates[recommended]
    if (rec.type === 'conclusion' && isDefinitionalTitle(rec.title)) {
      const alt = candidates.findIndex((c, i) =>
        i !== recommended && c.decomposable && c.type === 'conclusion' && !isDefinitionalTitle(c.title))
      if (alt >= 0) recommended = alt
    }
  }
  if (recommended < 0 && candidates.length > 0) {
    // Still let the user proceed: pick the most confident candidate and rely on
    // the explanation-frame fallback to grow the graph.
    recommended = candidates.reduce(
      (best, c, i) => (c.confidence > candidates[best].confidence ? i : best),
      0,
    )
    return { candidates, recommended, note: NO_DECOMPOSABLE_NOTE }
  }
  return { candidates, recommended }
}

async function handleTargets(request: Request, headers: Record<string, string>): Promise<Response> {
  const gate = limiter.checkRequest('targets', request)
  if (!gate.ok) return limitedResponse(gate, headers)
  try {
    return await extractTargetsResponse(request, headers)
  } finally {
    gate.release()
  }
}

async function extractTargetsResponse(request: Request, headers: Record<string, string>): Promise<Response> {
  const apiKey = Deno.env.get('LLM_API_KEY')
  const baseUrl = Deno.env.get('LLM_BASE_URL')
  const model = Deno.env.get('LLM_MODEL')
  if (!apiKey || !baseUrl || !model) {
    return Response.json({ ok: false, error: 'service_not_configured' }, { status: 503, headers })
  }

  let paperText: string | null = null
  try {
    const text = await request.text()
    if (text.length <= MAX_BODY_CHARS) {
      const raw = JSON.parse(text) as Record<string, unknown>
      if (typeof raw === 'object' && raw !== null && withinLimit(raw.paperText, MAX_PAPER_CHARS)) {
        paperText = raw.paperText
      }
    }
  } catch {
    paperText = null
  }
  if (paperText === null) {
    return Response.json({ ok: false, error: 'invalid_input' }, { status: 400, headers })
  }

  const systemPrompt = buildTargetsSystemPrompt()
  let upstream: Response
  try {
    upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, JSON.stringify({ paperText: targetsContext(paperText) }), true)
    if (upstream.status === 400 || upstream.status === 404 || upstream.status === 422) {
      upstream = await callLlm(baseUrl, apiKey, model, systemPrompt, JSON.stringify({ paperText: targetsContext(paperText) }), false)
    }
  } catch (err) {
    console.error('targets_fetch_failed', err instanceof Error ? err.name : 'unknown')
    return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  }
  if (!upstream.ok) {
    console.error('targets_http_status', upstream.status)
    return Response.json({ ok: false, error: 'upstream_error' }, { status: 502, headers })
  }

  let content = await readLlmContent(upstream)
  let parsed = content === null ? null : parseJsonLoose(content)
  if (parsed === null) {
    try {
      const retry = await callLlm(
        baseUrl, apiKey, model,
        `${systemPrompt}\n上一次输出不是合法 JSON。这次只输出一个合法 JSON 对象，不要 Markdown、不要解释。`,
        JSON.stringify({ paperText: targetsContext(paperText) }), true, 0,
      )
      if (retry.ok) {
        content = await readLlmContent(retry)
        parsed = content === null ? null : parseJsonLoose(content)
      }
    } catch {
      // keep parsed = null
    }
  }
  const result = parsed === null ? null : validateTargetsOutput(parsed)
  if (!result) {
    return Response.json({ ok: false, error: 'invalid_json' }, { status: 400, headers })
  }
  return Response.json({ ok: true, ...result }, { headers })
}

export async function handler(request: Request): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store' }
  const { pathname } = new URL(request.url)
  if (pathname === '/health' || pathname.endsWith('/health')) {
    if (request.method !== 'GET') {
      return Response.json(
        { ok: false, error: 'method_not_allowed' },
        { status: 405, headers: { ...headers, Allow: 'GET' } },
      )
    }
    return Response.json({ ok: true, service: 'prereq', mode: 'sites-function' }, { headers })
  }
  if (pathname === '/expand' || pathname.endsWith('/expand')) {
    if (request.method !== 'POST') {
      return Response.json(
        { ok: false, error: 'method_not_allowed' },
        { status: 405, headers: { ...headers, Allow: 'POST' } },
      )
    }
    return handleExpand(request, headers)
  }
  if (pathname === '/targets' || pathname.endsWith('/targets')) {
    if (request.method !== 'POST') {
      return Response.json(
        { ok: false, error: 'method_not_allowed' },
        { status: 405, headers: { ...headers, Allow: 'POST' } },
      )
    }
    return handleTargets(request, headers)
  }
  if (pathname === '/figures' || pathname.endsWith('/figures')) {
    if (request.method !== 'POST') {
      return Response.json(
        { ok: false, error: 'method_not_allowed' },
        { status: 405, headers: { ...headers, Allow: 'POST' } },
      )
    }
    return handleFigures(request, headers)
  }
  return Response.json({ ok: false, error: 'not_found' }, { status: 404, headers })
}