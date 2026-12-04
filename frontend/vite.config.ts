import react from '@vitejs/plugin-react'
import { loadEnv, type Plugin, defineConfig } from 'vite'
import { handleLogsRequest, type LogsResponse } from './api/logs.js'

function logsApiPlugin(apiKey: string | undefined): Plugin {
  return {
    name: 'etherscan-logs-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const requestUrl = new URL(req.url ?? '/', 'http://localhost')
        if (requestUrl.pathname !== '/api/logs') {
          next()
          return
        }

        const query: Record<string, unknown> = {}
        for (const name of ['fromBlock', 'toBlock', 'page']) {
          const values = requestUrl.searchParams.getAll(name)
          if (values.length === 1) query[name] = values[0]
          if (values.length > 1) query[name] = values
        }

        const response: LogsResponse = {
          status(status) {
            res.statusCode = status
            return response
          },
          setHeader(name, value) {
            res.setHeader(name, value)
          },
          json(body) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify(body))
          },
        }

        void handleLogsRequest({ method: req.method, query }, response, apiKey)
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react(), logsApiPlugin(env.ETHERSCAN_API_KEY)],
  }
})
