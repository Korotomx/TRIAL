import Canvas from './components/Canvas'

export default function App() {
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b border-ink-800 px-4 py-2 md:gap-3 md:px-6 md:py-4">
        <h1 className="text-base font-semibold tracking-tight text-mist-100 md:text-xl">
          Prereq
        </h1>
        <span className="text-xs text-mist-500 md:text-sm">先修知识图谱</span>
      </header>
      <main className="min-h-0 flex-1 p-4 md:p-6">
        <Canvas />
      </main>
    </div>
  )
}