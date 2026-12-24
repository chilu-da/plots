import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { collaboration } from './collaboration.ts'
import { Hono } from 'hono'
import { api } from './api.ts'
import { fail } from './store.ts'
import { daily, database, disk, home } from './disk.ts'

const port = Number(process.env.PORT || 4317)
const { db } = database(home),
  storage = disk(home)
const auth = async (req: Request) => {
  if (new URL(req.url).host !== '127.0.0.1:' + port) fail(403, 'この端末からのみ接続できます。')
  return {
    db,
    storage,
    workspace: 'local',
    actor: 'local',
    local: true,
    role: 'owner' as const,
    keys: {},
  }
}
const app = new Hono()
app.route(
  '/api/collab',
  collaboration(auth, () => ({ db, keys: {}, storage, local: true })),
)
app.route('/', api(auth))
app.use('/*', serveStatic({ root: './dist' }))
serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () =>
  console.log('Plot   http://127.0.0.1:' + port),
)
const tick = () =>
  daily().catch(() =>
    console.error('日次バックアップに失敗しました。保存先と空き容量を確認してください。'),
  )
void tick()
setInterval(tick, 3600000).unref()
