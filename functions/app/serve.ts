import { handler } from './handler.ts'

// Local launcher entrypoint. Production uses index.ts (Qoder Sites Functions).
const port = Number(Deno.env.get('PORT') ?? 8787)
console.log(`Local functions listening on http://127.0.0.1:${port}`)
Deno.serve({ port, onListen: () => {} }, handler)
