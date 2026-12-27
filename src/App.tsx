import { useEffect, useState } from 'react'
import Canvas from './components/Canvas'

export default function App() {
  const [crt, setCrt] = useState(
    () => window.localStorage.getItem('backward-crt') !== 'off',
  )

  useEffect(() => {
    window.localStorage.setItem('backward-crt', crt ? 'on' : 'off')
  }, [crt])

  return (
    <div className="flex h-full flex-col">
      {crt && <div className="crt-overlay" aria-hidden="true" />}
      <header className="app-header relative z-40 flex items-center gap-3 border-b border-ink-700 bg-ink-950/95 px-4 py-2.5 md:px-6">
        <img
          src="/backward-icon.png"
          alt="Backward"
          className="h-11 w-11 shrink-0 rounded-2xl drop-shadow-[0_6px_16px_rgba(0,0,0,0.55)]"
        />
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h1 className="font-pixel text-[13px] uppercase tracking-[0.16em] text-mist-100">
              Backward
            </h1>
            <span className="hidden font-mono text-[9px] uppercase tracking-[0.14em] text-mist-600 sm:inline">
              v0.5
            </span>
          </div>
          <p className="font-script text-[16px] leading-4 text-peach-300">
            Plan backwards. Learn forwards.
          </p>
        </div>
        <div className="ml-auto flex items-center gap-4">
          <span className="hidden items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-mist-500 lg:flex">
            <span>Source-anchored</span>
            <span className="text-ink-600">/</span>
            <span>Derivable</span>
            <span className="text-ink-600">/</span>
            <span>No login</span>
          </span>
          <span className="hidden font-mono text-[9px] uppercase tracking-[0.14em] text-mist-600 sm:inline">
            CRT
          </span>
          <button
            type="button"
            className="crt-toggle"
            aria-pressed={crt}
            aria-label="Toggle CRT scanline texture"
            title="Toggle CRT texture"
            onClick={() => setCrt((v) => !v)}
          />
        </div>
      </header>
      <main className="relative min-h-0 flex-1 overflow-hidden p-2 md:p-4">
        <Canvas />
      </main>
    </div>
  )
}
