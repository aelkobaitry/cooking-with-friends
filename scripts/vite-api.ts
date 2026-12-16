import { existsSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import path from 'node:path'
import { loadEnv, type Plugin, type ViteDevServer } from 'vite'

// Serves api/*.ts on the dev server the way Vercel runs them, so local dev and the
// end-to-end tests don't need the Vercel CLI.
export function vercelApi(): Plugin {
  return {
    name: 'vercel-api',
    // Vitest runs a dev server too; unit tests mustn't see .env.local.
    apply: (_config, { command }) => command === 'serve' && !process.env.VITEST,
    configureServer(server) {
      // Vercel gives functions every variable in .env files; the browser still gets only envPrefix ones.
      const files = loadEnv(server.config.mode, server.config.envDir || server.config.root, '')
      for (const [key, value] of Object.entries(files)) process.env[key] ??= value

      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next()
        handle(server, req, res).catch((error: unknown) => {
          server.config.logger.error(
            `/api failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
          )
          if (!res.headersSent) res.statusCode = 500
          res.end()
        })
      })
    },
  }
}

async function handle(server: ViteDevServer, req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const name = url.pathname.slice('/api/'.length)
  const file = path.join(server.config.root, 'api', `${name}.ts`)
  if (!/^[a-z0-9-]+$/.test(name) || !existsSync(file)) {
    res.statusCode = 404
    res.end()
    return
  }

  const method = req.method ?? 'GET'
  const module = await server.ssrLoadModule(file)
  const handler: unknown = module[method]
  if (typeof handler !== 'function') {
    res.statusCode = 405
    res.end()
    return
  }

  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value)
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const body = method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks)

  const response = (await handler(new Request(url, { method, headers, body }))) as Response
  res.statusCode = response.status
  response.headers.forEach((value, key) => res.setHeader(key, value))
  res.end(Buffer.from(await response.arrayBuffer()))
}
