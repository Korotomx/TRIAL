import { FRAME_LABELS, MAX_FOCUS_CHARS } from '../../functions/app/contract'
import { useRef, useState } from 'react'
import type { Frontier, PlanRelation, PlanRow } from '../graph/frontier'
import type { GraphNode, Lens } from '../types/graph'
import type { Actions } from '../state/availableActions'

export type PlanView = 'plan' | 'graph'
export interface StudyPlanProps {
  plan: Frontier
  actionsFor: (id: string) => Actions
  onView: (view: PlanView, id?: string) => void
  withdrawalSteps: (id: string) => { id: string; warrant: string }[]
  onMastery: (id: string, state: GraphNode['mastery'], step?: string) => void
  onExpand: (id: string) => void
  drafts: Record<string, string>
  onDraft: (id: string, value: string) => void
  onAsk: (id: string, question: string, lens?: Lens) => Promise<boolean>
  onExplain: (id: string) => void
  onRetry: (id: string) => void
  onCheck: (edgeId: string, checked: boolean) => void
  onAcknowledge: (edgeId: string, acknowledged: boolean) => void
  status?: string
  merge?: { added: number; reused: number; changed: number; pruned: number }
}

const sections = [
  ['now', 'Now · 现在学'], ['next', 'Next · 接下来'], ['later', 'Later · 稍后'],
  ['pending', '待处理'], ['satisfied', '已满足 / 已跳过'],
  ['inactive', '暂不需要'], ['evidence', '背景与证据'],
] as const
const empty = {
  satisfied: '目标已满足或已跳过，可在目标行恢复。',
  direct: '没有未满足的前置，可以直接学习目标。',
  retry: '目标操作失败，请查看目标行并重试。',
  clarify: '目标需要澄清，请在目标行选择视角并缩小问题范围。',
  pending: '请先处理下方待处理项。',
  missing: '缺少可用材料，请查看目标或待处理项。',
  checks: '学习前置已满足，尚需推导检查或争议确认。',
}
const issues = { clarify: '选择视角并收敛问题', retry: '操作失败，待重试', missing: '缺材料，需补充解释或追问' }
const verificationLabels = {
  verified: '已核验', partial: '部分支持', unchecked: '未核验', external: '外部知识', unsupported: '引文不支持',
}
const states = { unknown: '未掌握', learning: '学习中', known: '已懂', skip: '已跳过' }
const button = 'btn btn-sm btn-secondary'
const percent = (n: number) => Math.round(n * 100) + '%'

export function PlanSwitch({ view, onView }: Pick<StudyPlanProps, 'onView'> & { view: PlanView }) {
  return <nav aria-label="工作区视图" className="study-tools">
    <button className={button} aria-pressed={view === 'plan'} onClick={() => onView('plan')}>Study Plan</button>
    <button className={button} aria-pressed={view === 'graph'} onClick={() => onView('graph')}>Graph</button>
  </nav>
}

function Source({ node }: { node: GraphNode }) {
  const s = node.source
  return <details>
    <summary>{node.external ? (node.illustrative ? '外部知识 · 示意，非原文数据' : '外部知识') : '来源与引文'}</summary>
    {s && <>
      <p>{[s.docId, s.section, s.page != null && 'p.' + s.page].filter(Boolean).join(' · ')}</p>
      <blockquote>{s.quote}</blockquote>
      <p>{s.supportReason}</p>
    </>}
    {!s && !node.external && <p>暂无原文引文</p>}
    {node.sourceNote}
    {node.externalSources?.map(ref => <p key={ref.url}>{ref.title} · {ref.trust} · {ref.url}</p>)}
  </details>
}

function Evidence({ relation: r, callbacks }: { relation: PlanRelation; callbacks: StudyPlanProps }) {
  const { edge, from, to } = r
  const slot = r.kind === 'frame' && Object.hasOwn(FRAME_LABELS, edge.type)
    ? FRAME_LABELS[edge.type as keyof typeof FRAME_LABELS] : null
  return <div className="study-relation">
    {slot && <h4>{slot}</h4>}
    <strong>{from.title} → {to.title}</strong> · {edge.type} · {verificationLabels[r.verification]}
    <p>{edge.warrant}</p>
    <small>关系置信 {percent(edge.confidence)} · {from.effortMin == null ? '用时未知' : from.effortMin + ' min'}</small>
    <Source node={from} />
    {r.checkable && <label><input type="checkbox" checked={r.checked} disabled={!r.toggleable}
      onChange={e => callbacks.onCheck(edge.id, e.target.checked)} /> 已检查推导：{from.title} → {to.title}</label>}
    {r.kind !== 'frame' && edge.type === 'contradicts' && <label>
      <input type="checkbox" checked={r.acknowledged}
        onChange={e => callbacks.onAcknowledge(edge.id, e.target.checked)} /> 已确认反驳
    </label>}
  </div>
}

function Question({ node, actions, callbacks }: {
  node: GraphNode; actions: Actions; callbacks: StudyPlanProps
}) {
  const draft = callbacks.drafts[node.id] ?? ''
  const refine = node.status === 'ill_structured'
  return <form className="study-tools" onSubmit={async e => {
    e.preventDefault()
    const lens = new FormData(e.currentTarget).get('lens') as Lens | null
    // The controller clears only the submitted text, including after a successful retry.
    await callbacks.onAsk(node.id, draft.trim(), lens ?? undefined)
  }}>
    {refine && <select aria-label="选择视角" name="lens">
      {actions.lenses.map(lens => <option key={lens}>{lens}</option>)}
    </select>}
    <input aria-label={'追问 ' + node.title} placeholder={refine ? '缩小问题范围' : '想追问什么？'}
      maxLength={MAX_FOCUS_CHARS} value={draft} onChange={e => callbacks.onDraft(node.id, e.target.value)} />
    <button className={button} disabled={!draft.trim() || !(refine ? actions.canRefine : actions.canFocus)}>
      {refine ? '重新分析' : '追问'}
    </button>
    {actions.canRetry && draft && <span role="status">未成功，问题已保留。</span>}
  </form>
}

function Item({ row, callbacks }: { row: PlanRow; callbacks: StudyPlanProps }) {
  const { node, incoming, outgoing } = row
  const { id } = node
  const actions = callbacks.actionsFor(id)
  const [withdraw, setWithdraw] = useState<'unknown' | 'learning' | null>(null)
  const steps = withdraw && row.mastery === 'known' ? callbacks.withdrawalSteps(id) : []
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const cached = actions.loaded || node.childrenLoaded || incoming.length > 0
  return <article className="study-item" aria-label={node.title}>
    <small>{node.status} · {row.derived ? '推导完成' : states[row.mastery]}
      {row.depth >= 0 && ' · 深度 ' + row.depth} · 置信 {percent(node.confidence)}
      {node.effortMin != null && ' · ' + node.effortMin + ' min'}
      {row.canTrace && actions.canExpand && ' · 可查前置'}</small>
    <h3>{node.title}</h3>
    <p>{node.oneLine}</p>
    {row.issue && !(actions.expanding && row.issue === 'missing') && <p>{issues[row.issue]} {node.externalExplainError}</p>}
    {row.blockers.length > 0 && <p>尚需 {row.blockers.map(b => b.title).join('、')}</p>}
    {outgoing.map(r => <p key={r.edge.id}>
      {r.kind === 'learning' ? '用于' : '关联'} {r.to.title} · {r.edge.warrant} · {verificationLabels[r.verification]}
    </p>)}
    <div className="study-tools">
      <button className={button} aria-expanded={open}
        disabled={!open && !cached && !actions.canExpand}
        onClick={() => {
          if (!open && !cached && actions.canExpand) callbacks.onExpand(id)
          setOpen(!open)
        }}>{open ? '收起关系' : cached ? '查看关系' : actions.canExpand ? '展开前置' : '查看已有关系'}</button>
      <button ref={trigger} className={button} aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}>详情</button>
      <button className={button} onClick={() => callbacks.onView('graph', id)}>在图里看</button>
      {actions.canExplain && <button className={button} onClick={() => callbacks.onExplain(id)}>补外部解释</button>}
      {actions.canRetry && <button className={button} onClick={() => callbacks.onRetry(id)}>重试</button>}
    </div>
    {open && <>
      {incoming.length > 0 && actions.canExpand &&
        <button className={button} onClick={() => callbacks.onExpand(id)}>补查前置</button>}
      {actions.hint && <p>{actions.hint}</p>}
      {!incoming.length && !actions.expanding && <p>暂无直接关系</p>}
      {(['learning', 'frame', 'context'] as const).map(kind => {
        const relations = incoming.filter(r => r.kind === kind)
        return relations.length > 0 && <section key={kind}>
          <h4>{{ learning: '直接前置', frame: '解释框架', context: '背景与争议' }[kind]}</h4>
          {relations.map(r => <Evidence key={r.edge.id} relation={r} callbacks={callbacks} />)}
        </section>
      })}
    </>}
    {node.questions?.map(q => <p key={q}>{q}</p>)}
    {actions.live && !node.external && <Question node={node} actions={actions} callbacks={callbacks} />}
    <div className="study-tools" role="group" aria-label="学习状态">
      {(['known', 'learning', 'skip', 'unknown'] as const).map(value =>
        <button key={value} className={button} aria-pressed={row.mastery === value}
          onClick={() => {
            if ((value === 'unknown' || value === 'learning') && callbacks.withdrawalSteps(id).length) {
              setWithdraw(value)
              return
            }
            setWithdraw(null)
            callbacks.onMastery(id, value)
          }}>
          {{ known: '标懂', learning: '学习', skip: '跳过', unknown: '恢复' }[value]}
        </button>)}
    </div>
    {withdraw && steps.length > 0 && <div className="study-tools">
      <label>选择要撤回的推导步骤以{withdraw === 'learning' ? '转为学习中' : '恢复为未掌握'}
        <select value="" onChange={event => {
          callbacks.onMastery(id, withdraw, event.target.value)
          setWithdraw(null)
        }}>
          <option disabled value="">请选择步骤…</option>
          {steps.map(step => <option key={step.id} value={step.id}>
            {incoming.find(r => r.edge.id === step.id)?.from.title} · {step.warrant}
          </option>)}
        </select>
      </label>
      <button className={button} onClick={() => setWithdraw(null)}>取消</button>
    </div>}
    <dialog className="study-sheet" aria-label={node.title} ref={dialog}
      onClose={() => trigger.current?.focus()}>
      <button className={button} onClick={() => dialog.current?.close()}>返回</button>
      <h3>{node.title}</h3>
      <p>{node.oneLine}</p>
      <p>{node.stopReason}</p>
      <Source node={node} />
      {outgoing.map(r => <Evidence key={r.edge.id} relation={r} callbacks={callbacks} />)}
    </dialog>
  </article>
}

export function StudyPlan(props: StudyPlanProps) {
  const { plan, status, merge } = props
  return <section className="study-plan" aria-label="学习计划">
    <header>
      <PlanSwitch view="plan" onView={props.onView} />
      <strong>{plan.goal.node.title}</strong>
      <div role="status" aria-live="polite" aria-atomic="true">
        Now {plan.now.length} · Next {plan.next.length} · Later {plan.later.length} · 待处理 {plan.pending.length}
        {status && ' · ' + status}
        {merge && <p>新增 {merge.added} · 复用 {merge.reused} · 改边 {merge.changed} · 被剪 {merge.pruned}</p>}
      </div>
    </header>
    {plan.emptyReason && !(plan.emptyReason === 'missing' && props.actionsFor(plan.goal.node.id).expanding) && <p>{empty[plan.emptyReason]}</p>}
    <h2>目标</h2>
    <Item row={plan.goal} callbacks={props} />
    {sections.flatMap(([key, label]) => [
      <h2 key={'section:' + key}>{label} · {plan[key].length}</h2>,
      ...plan[key].map(row => <Item key={'row:' + row.node.id} row={row} callbacks={props} />),
    ])}
  </section>
}
