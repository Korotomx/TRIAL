import { useEffect, useState } from 'react'
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { layoutGraph, type GraphNodeFlow } from '../graph/layout'
import { sampleGraph } from '../graph/sample'
import GraphNodeCard from './GraphNode'

const nodeTypes = { graphNode: GraphNodeCard }

export default function Canvas() {
  const [nodes, setNodes] = useState<GraphNodeFlow[]>([])
  const [edges, setEdges] = useState<Edge[]>([])

  useEffect(() => {
    let cancelled = false
    layoutGraph(sampleGraph).then((result) => {
      if (cancelled) return
      setNodes(result.nodes)
      setEdges(result.edges)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="dark h-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
      {nodes.length === 0 ? (
        <div className="flex h-full items-center justify-center">
          <p className="text-sm text-slate-500">布局计算中…</p>
        </div>
      ) : (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          onInit={(instance) => {
            requestAnimationFrame(() => instance.fitView())
          }}
          minZoom={0.2}
        >
          <Background />
          <Controls />
          <MiniMap pannable zoomable />
        </ReactFlow>
      )}
    </div>
  )
}