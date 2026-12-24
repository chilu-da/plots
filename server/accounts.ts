import { z } from 'zod'
import type { Hono } from 'hono'
import { owner, sql, fail, type Context } from './store.ts'
export type AuthContext<E extends object> = { Bindings: E; Variables: { session: Context } }
const emailRule = z
  .email()
  .max(254)
  .transform((x) => x.toLowerCase())
export function accountRoutes<E extends object>(app: Hono<AuthContext<E>>) {
  app.get('/api/account', async (c) => {
    const s = c.var.session
    const info = await sql(s, 'SELECT name FROM workspaces WHERE id=?').first<{ name: string }>()
    return c.json({ workspace: info?.name, email: s.email, role: s.role })
  })
  app.get('/api/members', async (c) => {
    const s = c.var.session
    owner(s)
    const { results } = await sql(
      s,
      `SELECT i.email,i.role,mp.subject IS NOT NULL AS joined
   FROM workspace_invites i LEFT JOIN member_profiles mp
   ON mp.workspace=i.workspace AND mp.email=i.email WHERE i.workspace=? ORDER BY i.email`,
    ).all()
    return c.json(results)
  })
  app.post('/api/members', async (c) => {
    const s = c.var.session
    owner(s)
    if (s.local) fail(403, '招待は Cloudflare でログインした環境で利用できます。')
    const { email, role } = z
      .object({ email: emailRule, role: z.enum(['editor', 'viewer', 'remove']) })
      .parse(await c.req.json())
    if (email === s.email) fail(422, '自分の権限は変更できません。')
    if (role === 'remove') {
      // Access still verifies the login, but an invite-managed member cannot use the app.
      await sql(s, 'DELETE FROM workspace_invites WHERE workspace=? AND email=?', email).run()
    } else {
      const result = await sql(
        s,
        `INSERT INTO workspace_invites(workspace,email,role)
    SELECT ?1,?2,?3 WHERE EXISTS(SELECT 1 FROM workspace_invites WHERE workspace=?1 AND email=?2)
      OR (SELECT COUNT(*) FROM workspace_invites WHERE workspace=?1)<49
    ON CONFLICT(workspace,email) DO UPDATE SET role=excluded.role`,
        email,
        role,
      ).run()
      if (!result.meta.changes) fail(409, '招待は49件まで登録できます。')
    }
    return c.json({ ok: true })
  })
}
