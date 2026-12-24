import { z } from 'zod'
import type { Hono } from 'hono'
import { sql, type Context } from './store.ts'
import { profileIcon, setProfileIcon } from './profile-icons.ts'
export type AuthContext<E extends object> = { Bindings: E; Variables: { session: Context } }
export function accountRoutes<E extends object>(app: Hono<AuthContext<E>>) {
  app.get('/api/account', async (c) => {
    const s = c.var.session
    const info = await sql(s, 'SELECT name FROM workspaces WHERE id=?').first<{ name: string }>()
    const profile = await sql(
      s,
      'SELECT name FROM profile_names WHERE workspace=? AND subject=?',
      s.actor,
    ).first<{ name: string }>()
    return c.json({
      workspace: info?.name,
      email: s.email,
      role: s.role,
      name: profile?.name,
      icon: (await profileIcon(s))?.data,
      provider: s.local ? 'local' : s.authProvider,
    })
  })
  app.post('/api/account/icon', async (c) => {
    const { icon } = z.object({ icon: z.string().max(90000).nullable() }).parse(await c.req.json())
    return c.json({ icon: await setProfileIcon(c.var.session, icon) })
  })
  app.post('/api/account', async (c) => {
    const s = c.var.session
    const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(await c.req.json())
    await sql(
      s,
      `INSERT INTO profile_names(workspace,subject,name) VALUES(?,?,?)
      ON CONFLICT(workspace,subject) DO UPDATE SET name=excluded.name`,
      s.actor,
      name,
    ).run()
    return c.json({ name })
  })
}
