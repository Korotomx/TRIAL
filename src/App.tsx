import Canvas from './components/Canvas'
import { sampleGraph } from './graph/sample'

console.log(sampleGraph)
console.log(`nodes=${sampleGraph.nodes.length}, edges=${sampleGraph.edges.length}`)

export default function App() {
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-slate-800 px-6 py-4">
        <h1 className="text-xl font-semibold tracking-tight text-slate-100">
          Prereq
        </h1>
        <span className="text-sm text-slate-500">先修知识图谱</span>
      </header>
      <main className="flex-1 p-6">
        <Canvas />
      </main>
    </div>
  )
}