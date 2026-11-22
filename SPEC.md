# Backward · 产品规格

> 产品名 **Backward**（原名「先修 Prereq」）。一句话：**从一个目标/结论倒推，拆出一张“先学什么”的依赖图；深度、预算、已知内容由你控制。** Plan backwards. Learn forwards.

### 设计哲学

1. **倒推而非顺读**：从结论或目标反推先修，不从第一章顺序读。
2. **可溯源**：每个节点必须锚定原文；外部知识显式标 `external`，示意内容标「示意」，不伪装成原文。
3. **渐进展开**：先给 3 层粗图，按「还不懂」逐层展开；可剪枝，停在用户能判断的粒度。
4. **拆不动就说拆不动**：定义、事实、争议、模糊主题不强行拆成树。

---

## 0. 背景与判断

读论文、学新课、写综述时，最痛苦的不是“没有资料”，而是：

- 不知道结论依赖哪些前置概念；
- 不知道某个前置要学到什么程度；
- 一旦展开就指数级膨胀，收不回来；
- 思维导图只给层级，不给依赖；ChatGPT 只给线性解释，给不了可导航的结构。

本产品把“学习/论证的结构”变成可操作对象：**目标 → 依赖图 → 裁剪 → 学习计划**。图是界面，收敛策略才是产品。

### 核心洞察

1. **同一份材料，目标不同，图完全不同。** 先确认目标，再展开。
2. **展开到“用户能判断”就够了。** 先给粗图 + 折叠前沿，用户决定往哪深挖。
3. **拆不动就说拆不动。** 定义、事实、争议、模糊主题不能被强行拆成逻辑树。

---

## 1. 目标 / 非目标

### 目标（v0.1）

- 输入一篇论文（摘要/引言/结论或全文粘贴），选择一个 target；
- 生成 2 层粗图 + 可展开前沿；
- 每个节点有定义、为什么需要、来源引文、置信度；
- 每条边有一句话 warrant；
- 支持“我已掌握/不学”剪枝、主线保持、深度/预算控制；
- 明确处理“不可拆/非逻辑/有争议”的情况；
- 导出 Markdown 学习计划；
- 公开部署、免登录可用。

### 非目标（v0.1）

- 整本书、英语作文、任意学习目标的完整支持（引擎预留 lens，但只做论文入口）；
- 自动判断推断的逻辑有效性；
- 全文 PDF 解析；
- 多用户、账号、数据库；
- 自动生成课程/视频/题目；
- 替代人的最终判断。

---

## 2. 核心概念

### 2.1 Goal Contract（目标合同）

没有目标，就没有“该拆到哪”的判据。第一屏必须让用户确认目标。

- 从材料中抽取 **3 个候选 target**，排序并给推荐理由；
- 用户选择或自定义；
- 目标类型决定 lens 与边类型：

| Target 类型 | 图的重点 | 默认 Lens |
|---|---|---|
| 理解结论 | 概念、假设、定义 | concept / argument |
| 复现方法 | 数据、步骤、参数、环境 | method |
| 批判证据 | 主张、证据、反例 | critique |
| 学会概念 | 前置概念、定义、例子 | concept |
| 写一篇 | 论点、分论点、证据 | argument |
| 教会别人 | 前置、例子、常见误解 | concept / method |
| 自定义 | 由用户描述 | 自动推荐 |

### 2.2 Target 优先级

候选 target 的默认排序：

1. **主结论/核心主张**（推荐，最像“落脚点”）
2. **关键方法/核心概念**
3. **指定章节/段落中的具体主张**
4. 自定义

用户改 target 时，图**重挂根（re-root）**，不重建节点池；主线重新计算。

### 2.3 Lens（视角）

同一份材料可以有不同的“拆法”。Lens 决定允许的边类型，避免把“主题联想”误当成“逻辑依赖”。

| Lens | 用途 | 允许的主要边 |
|---|---|---|
| `argument` | 论证结构 | supports, contradicts, assumes, derives |
| `concept` | 概念先修 | requires, defines, exemplifies, contradicts |
| `method` | 方法/实验步骤 | requires, precedes, derives |
| `chronology` | 时间/因果链 | precedes, derives |
| `theme` | 主题/母题（非逻辑） | thematic, contradicts |
| `critique` | 批判/局限 | assumes, contradicts, requires |

视觉区分：

- 逻辑边：实线；
- 主题边：点线（明确标注“主题关联，非逻辑依赖”）；
- 争议边：红色虚线；
- 低置信度边：灰色虚线，默认折叠。

### 2.4 Decomposition Status（拆解状态）

每个节点必须有一个状态。**“不可拆”是合法输出，不是失败。**

| 状态 | 含义 | UI 行为 |
|---|---|---|
| `structured` | 可以继续拆 | 显示展开按钮/前沿预览 |
| `atomic_definition` | 定义/术语，已到叶子 | 叶子卡，显示“为什么到此为止” |
| `atomic_fact` | 单一事实/观察 | 叶子卡，可展开“条件/证据”，不再拆逻辑 |
| `atomic_skill` | 单一操作/技能 | 叶子卡，可展开“步骤”，不再拆概念 |
| `ill_structured` | 主题太宽/目标模糊，无法直接拆 | 弹出 Lens 选择 + 3 个收敛问题，不生成树 |
| `contested` | 来源冲突/学界有争议 | 分叉为“支持/反对”，红色标记，不强行合一 |
| `insufficient_source` | 源文没覆盖，需要外部知识 | 虚线“外部知识”节点，明确标注 |
| `unknown` | 找不到 warrant | 灰色“?”节点，禁止展开 |

### 2.5 Node / Edge Schema

```ts
type NodeType =
  | 'goal' | 'claim' | 'concept' | 'skill'
  | 'evidence' | 'definition' | 'example'
  | 'counterexample' | 'question' | 'external';

type EdgeType =
  | 'requires' | 'supports' | 'contradicts' | 'defines'
  | 'exemplifies' | 'assumes' | 'derives' | 'precedes' | 'thematic';

type DecompositionStatus =
  | 'structured' | 'atomic_definition' | 'atomic_fact'
  | 'atomic_skill' | 'ill_structured' | 'contested'
  | 'insufficient_source' | 'unknown';

interface SourceSpan {
  docId: string;
  page?: number;
  section?: string;
  quote: string;        // 逐字引文，不允许改写
}

interface GraphNode {
  id: string;
  type: NodeType;
  title: string;
  oneLine: string;      // 一句话定义/说明
  whyNeeded: string;    // 为什么父节点需要它（一句话）
  source: SourceSpan | null;
  external?: boolean;   // 源文未覆盖，来自外部知识
  status: DecompositionStatus;
  confidence: number;   // 0-1
  mastery: 'unknown' | 'known' | 'learning' | 'skip';
  effortMin?: number;   // 预计学习时间
  childrenLoaded: boolean;
  stopReason?: string;  // 为什么到此为止（定义/事实/技能/无依据）
}

interface GraphEdge {
  id: string;
  from: string;         // 前置/证据
  to: string;           // 依赖方/主张
  type: EdgeType;
  warrant: string;      // 一句话：凭什么连
  confidence: number;
  required: boolean;    // 必修/选修
}
```

**方向约定**：`from` 是前置/证据，`to` 是依赖方/主张；箭头指向 `to`。

### 2.6 Detail Level / Frontier / Mainline

- **Detail Level**：
  - `overview`：2 层，≤12 节点（默认）
  - `standard`：3 层，≤30 节点
  - `deep`：4 层，≤60 节点
- **Frontier（前沿）**：折叠的节点显示 `＋3 前置：softmax、attention weights、positional encoding`。
  - 只显示标题，不生成详情；
  - 用户点开才继续推理；
  - 这是“先展开一定量，用户再决定”的核心交互。
- **Mainline（主线）**：从 goal 到最深必修叶子的一条/多条关键路径。
  - 主线默认展开；
  - 侧枝默认折叠；
  - “只看主线”开关。

---

## 3. 用户流程（5 步以内）

1. **放入材料**：粘贴论文摘要/引言/结论，或上传文本。
2. **确认目标**：从 3 个候选 target 中选一个，或自定义；选 lens（可自动推荐）。
3. **看粗图**：2 层依赖图 + 折叠前沿；主线高亮。
4. **逐点细化**：点节点 → 右侧看“为什么需要/定义/原文/可信度”；点 `＋N` 展开；点“我已掌握”剪枝。
5. **导出计划**：Markdown 学习顺序 + 关键路径 + 预计时间。

---

## 4. UI 布局

```
┌─────────────────────────────────────────────────────────────┐
│ 材料标题   [Target: 理解结论 ▾]  [Lens: concept ▾]  [导出]  │
├───────────────────────────────────────────────┬─────────────┤
│                                               │  节点检查器  │
│            Goal（顶部）                       │  ─────────  │
│              ↑                                │  标题        │
│      ┌───────┴───────┐                        │  类型/状态   │
│   Claim          Concept                      │  一句话定义  │
│      ↑               ↑                        │  为什么需要  │
│  Evidence        ＋3 前置                     │  原文引文    │
│                  （折叠）                     │  可信度      │
│                                               │  [展开]      │
│                                               │  [已掌握]    │
│                                               │  [不学]      │
├───────────────────────────────────────────────┴─────────────┤
│  Detail: ○overview ●standard ○deep   预算: 2h ▾   □只看必修  │
└─────────────────────────────────────────────────────────────┘
```

### 节点卡片

- 类型图标 + 标题；
- 一句话定义；
- 置信度圆点（绿/黄/灰）；
- 来源页码/段落；
- 掌握状态徽章；
- 折叠时显示 `＋N 前置`。

### 边

- 实线 = 必修；虚线 = 选修；
- 点线 = 主题关联（非逻辑）；
- 红色 = 争议；
- hover 显示 warrant；
- 点边可编辑 warrant（v0.1 可选）。

### 检查器

- 为什么需要（一句话，必填）；
- 定义/解释；
- 源文引文（逐字）+ 定位；
- 可信度：支持/部分/不支持/无法判断（引证核查插件）；
- 操作：展开、已掌握、不学、以此为新目标（re-root）。

### 无结构状态

- **定义/事实/技能**：叶子卡 + 徽章“已到叶子” + “为什么到此为止”。
- **模糊主题**：不画树，弹出 3 张 lens 卡 + 3 个收敛问题。
- **争议**：分叉为支持/反对，红色标记；不合并成单一结论。
- **源文未覆盖**：虚线外部节点 + “补充资料”入口。
- **未知**：灰色 `?` 节点，禁止展开。

---

## 5. LLM 契约

### 5.1 抽取目标

```json
{
  "candidates": [
    {
      "title": "self-attention 可以替代 recurrence 做序列转换",
      "type": "conclusion",
      "reason": "这是论文摘要与结论反复回到的主张",
      "confidence": 0.92
    }
  ],
  "recommended": 0
}
```

### 5.2 展开节点

输入：target、当前节点、已加载图、lens、detail level、maxChildren。
输出：children + edges + status。

```json
{
  "status": "structured",
  "children": [
    {
      "title": "scaled dot-product attention",
      "type": "concept",
      "oneLine": "用 QK^T/√d 计算注意力权重并对 V 加权求和",
      "whyNeeded": "它是 multi-head attention 的基本单元",
      "source": {"section": "3.2.1", "quote": "..."},
      "confidence": 0.9,
      "effortMin": 20
    }
  ],
  "edges": [
    {
      "from": "child:scaled-dot-product",
      "to": "node:multi-head",
      "type": "requires",
      "warrant": "multi-head 是多个 scaled dot-product attention 的并行拼接",
      "confidence": 0.88,
      "required": true
    }
  ]
}
```

### 5.3 硬规则

1. 没有 `source` 的节点，除非显式 `external: true`，否则丢弃。
2. 没有 `warrant` 的 `requires/supports/assumes/derives` 边，不允许出现。
3. 每次展开最多 5 个子节点，优先 3 个。
4. 定义/事实/技能 → 返回 `atomic_*`，不强行拆。
5. 主题太宽/目标模糊 → 返回 `ill_structured` + 3 个 lens + 3 个收敛问题，不返回树。
6. 来源冲突 → 返回 `contested` + 支持/反对两支。
7. 源文未覆盖 → `external: true` 或 `insufficient_source`，必须标注。
8. 找不到 warrant → `unknown`，不展开。
9. 置信度 < 0.5 的边默认虚线；< 0.3 默认隐藏。
10. 同一概念多路径到达 → 合并为同一 id，保留最强 warrant。

### 5.4 Warrant 生成

对每条边单独问：

> “为什么理解 [child] 是理解 [parent] 的必要/支持条件？用一句话回答，并指出源文依据；如果无法回答，输出 null。”

`null` → 不生成边。

### 5.5 证据核查（插件，非主线）

对 Claim/Evidence 节点：

```json
{
  "verdict": "support | partial | contradict | insufficient",
  "evidenceQuote": "...",
  "reason": "源文只报告相关，未证明因果",
  "confidence": 0.72
}
```

UI：节点右上角一个“可信度”徽章，点开是证据抽屉。v0.1 可以先只显示源文引文 + 人工判断，LLM 核查作为 stretch。

---

## 6. 收敛策略

1. **目标合同**：先确认 target，再展开。
2. **初始粗图**：overview 2 层、≤12 节点；前沿折叠但显示标题。
3. **主线优先**：只自动展开主线；侧枝折叠。
4. **三层预算**：detail level、节点数、时间预算。
5. **必修/选修**：默认只显示必修；选修折叠为 `＋N 可选`。
6. **已知/不学剪枝**：点“已掌握”折叠整个子树；点“不学”永久剪掉。
7. **叶子条件**：定义/事实/技能/已知/不相关/来源不足/低置信度 → 停止。
8. **懒加载**：点 `＋N` 才继续；不自动递归到底。
9. **去重合并**：同一概念多路径到达 → 一个节点，多父边。
10. **关键路径**：提供“最小可行路径”视图，只保留到 goal 的必修链。

---

## 7. 质量与评估

### 评估材料

- 2 篇论文（1 篇 ML、1 篇非 ML），各 10–15 个节点；
- 1 个“不可拆”案例（定义/事实）；
- 1 个“模糊主题”案例（如“学习机器学习”）；
- 1 个“争议”案例（可选）。

### 指标

- **Warrant 覆盖率**：有 warrant 的边 / 总边数（目标 100%）。
- **必要前置 precision**：人工标注“必要/有帮助/错误/不确定”，必要+有帮助占比（目标 ≥80%）。
- **假边率**：错误边 / 总边数（目标 <20%）。
- **收敛性**：从 overview 到 deep，节点数增长是否可控；用户是否能在 3 次点击内找到关键路径。
- **可用性**：3 位同学试用，是否愿意用它规划一次阅读/复习。

### 负例（必须演示）

- 一个定义节点：工具说“已到叶子”，不强行拆。
- 一个模糊主题：工具要求选 lens，不画假树。
- 一个争议节点：工具分叉支持/反对，不合并。

---

## 8. MVP 范围

### 必须有

- 论文文本输入 + 3 个 target 候选 + 用户确认；
- 2 层粗图 + 前沿预览；
- 节点检查器（定义、为什么需要、原文、置信度）；
- 边 warrant；
- detail level（overview/standard/deep）；
- 主线高亮 + 只看主线；
- 已掌握/不学剪枝；
- 3 种无结构状态 UI（atomic / ill_structured / contested）；
- 2 个内置示例；
- 导出 Markdown 学习计划；
- 免登录、公开访问、移动端可用。

### 可以做

- 证据核查抽屉（引证插件）；
- re-root（以某节点为新目标）；
- 自定义 target；
- JSON/Mermaid 导出；
- 简单的节点/边编辑。

### 这版不做

- 整本书；
- 英语作文；
- PDF 全文解析；
- 账号/数据库；
- 自动生成测验；
- 自动判断逻辑有效性。

---

## 9. 10 天计划

| 日期 | 任务 | 验收 |
|---|---|---|
| 11/21 | 报名/认证/领 Qoder；部署 hello function；测 LLM 出网 | 公网可打开的空白站 + 函数健康检查 |
| 11/22 | 定 schema、target 抽取、手工画一张标准图 | `SPEC` 里的 schema 落到代码；1 张手工图 |
| 11/23 | 节点/边展开 + warrant + status | 2 篇论文能出 2 层图；**Go/No-Go** |
| 11/24 | React Flow + ELK 布局 + 节点卡片 | 图可缩放/拖拽/折叠 |
| 11/25 | 检查器 + detail level + 主线/前沿 | 点节点出详情；切 level 有动画 |
| 11/26 | 已掌握剪枝 + 无结构状态 + lens 切换 | 3 个负例可演示 |
| 11/27 | 证据抽屉 + 导出 + 2 个内置示例 | 导出 Markdown；示例免输入可玩 |
| 11/28 | 3 位同学试用 + 修 + 录 90 秒演示 | 试用记录 + 视频 |
| 11/29 | 写作品帖 + 提交审核 | 帖子进审核 |
| 11/30 | 缓冲：修链接、补截图、社交分享 | 截止前确认公开可打开 |

### Go/No-Go（11/23）

- 如果 2 篇论文的图出现大量“为了连而连”的边，或节点没有源文依据 → 退回**半自动模式**：模型提议、用户增删改；仍可演示。
- 如果 UI 进度落后 → 砍掉证据抽屉和 lens 切换，保留 detail level + 主线 + 已掌握剪枝。

---

## 10. 作品帖大纲

标题：`【StudyHack】先修 Prereq：从结论倒推，拆到你会为止`

1. **自我介绍**：谁，为什么关心“先学什么”。
2. **作品是什么**：一句话——读论文/学新课时，从结论倒推出一张依赖图，深度和预算你自己定。
3. **为什么做**：读论文最痛的不是结论，是不知道要先补哪块；思维导图只给层级；ChatGPT 只给线性解释。
4. **怎么用**：5 步 + 3 张截图（目标选择、粗图、剪枝后）。
5. **用 Qoder 做出来的过程**：Spec、Repo Wiki、自定义 Skill（图 schema）、React Flow、部署日志、测试截图。
6. **与现有工具的区别**：Metacademy 手工固定领域；AI 思维导图是树不是依赖图；NotebookLM 是问答不是结构；Netron 是模型不是知识。
7. **诚实边界**：拆不动就说拆不动；定义/争议/模糊主题有专门状态；不判断逻辑有效性。
8. **评测**：2 篇论文、20 个节点、3 位同学试用；warrant 覆盖率、必要前置 precision、假边率。

---

## 11. 风险与降级

| 风险 | 降级 |
|---|---|
| LLM 生成的边不可靠 | 半自动：模型提议 + 用户编辑；低置信度边默认隐藏 |
| 图太大/太乱 | 只展开主线；overview 默认 12 节点；侧枝折叠 |
| UI 做不完 | 先做静态布局 + 检查器；动画后置 |
| 论文解析不稳 | 只支持粘贴文本；内置 2 篇示例 |
| 评委说“像思维导图” | 现场演示 warrant、剪枝、无结构状态、关键路径 |
| 评委说“ChatGPT 也能做” | 强调可导航结构 + 用户控制 + 源文锚定；现场改目标重挂根 |
| 时间不够 | 砍证据抽屉、砍 lens 切换、砍导出；保目标/粗图/检查器/剪枝 |

---

## 12. 命名备选

- 先修 Prereq（推荐：直接回答“先学什么”）
- 倒推 / Backtrace
- 拆到会
- 知识电路图 / Idea Netron
- 引理 Lemma（如果更偏论证/数学）

Tagline 备选：

> 从结论倒推，拆到你会为止。
>
> 先看清结构，再开始学。
>
> 拆不动的时候，它会说拆不动。
