import Canvas from './components/Canvas'

export default function App() {
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-ink-800 px-6 py-4">
        <h1 className="text-xl font-semibold tracking-tight text-mist-100">
          Prereq
        </h1>
        <span className="text-sm text-mist-500">先修知识图谱</span>
      </header>
      <main className="flex-1 p-6">
        <Canvas />
      </main>
    </div>
  )
}