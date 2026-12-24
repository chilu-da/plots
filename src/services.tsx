import { useState } from 'react'
import { ArrowSquareOut } from '@phosphor-icons/react'
import { services, uid, type Entry } from '../shared/model'
import { match, type Remote } from '../shared/service'
import { type Data, session, isOwner, post, message, save } from './data'
import { Actions, available, Button, Create, Form, date } from './ui'
export function Connections({ d, p }: { d: Data; p: Entry }) {
  const connections = available(d).filter((i) => i.project === p.id && i.kind === 'connection')
  const [data, set] = useState<Record<string, Remote[]>>({})
  const [busy, load] = useState(''),
    [msg, show] = useState<Record<string, string>>({})
  const [action, ask] = useState<{ row: Remote; i: Entry; op: string }>()
  async function refresh(i: Entry) {
    load(i.id)
    try {
      const list = await post<Remote[]>('services/' + i.id, {})
      set((prev) => ({ ...prev, [i.id]: list }))
      show((prev) => ({ ...prev, [i.id]: list.length ? '' : '取得した項目はありません' }))
    } catch (e) {
      show((prev) => ({ ...prev, [i.id]: message(e) }))
    } finally {
      load('')
    }
  }
  const deployments = connections.flatMap((i) => (i.provider === 'pages' ? data[i.id] || [] : []))
  return (
    <>
      {isOwner() && (
        <div className="tools justify-end mb-6">
          <Create d={d} project={p.id} kind="connection" label="連携先を追加" />
        </div>
      )}
      {connections.map((i) => {
        const url =
          i.provider === 'github'
            ? 'https://github.com/' + i.target
            : i.provider === 'figma'
              ? i.target
              : null
        return (
          <section key={i.id} className="mb-8">
            <div className="line">
              <div>
                <h2>{i.name}</h2>
                <small>
                  {services[i.provider!]}　{i.target}
                </small>
              </div>
              <div className="tools">
                {url && (
                  <a className="name" href={url} target="_blank" rel="noreferrer">
                    開く
                    <ArrowSquareOut />
                  </a>
                )}
                {!session.connections.includes(i.provider!) ? (
                  <>
                    <small>未接続</small>
                    {isOwner() && (
                      <Button asChild variant="secondary">
                        <a
                          href={
                            '#/settings/connections?provider=' +
                            (i.provider === 'worker' || i.provider === 'pages'
                              ? 'cloudflare'
                              : i.provider)
                          }
                        >
                          連携設定を開く
                        </a>
                      </Button>
                    )}
                  </>
                ) : (
                  isOwner() && (
                    <Button variant="secondary" disabled={!!busy} onClick={() => refresh(i)}>
                      {busy === i.id ? '取得中' : '取得'}
                    </Button>
                  )
                )}
                <Actions i={i} d={d} star={false} />
              </div>
            </div>
            {msg[i.id] && <p role="status">{msg[i.id]}</p>}
            {data[i.id]?.map((r, j) => {
              const { preview, production } = match(r, deployments)
              return (
                <div key={j} className="line">
                  <div className="min-w-0">
                    <small>
                      {r.type}　{r.state}　{r.environment}
                    </small>
                    {r.url ? (
                      <a className="underline" href={r.url} rel="noreferrer" target="_blank">
                        {r.label}
                      </a>
                    ) : (
                      r.label
                    )}
                    <small>
                      {r.branch} {r.base && '→ ' + r.base} {r.sha?.slice(0, 10)}{' '}
                      {r.date && date(Date.parse(r.date))}
                    </small>
                    {r.checks && <small>{r.checks}</small>}
                    {r.type === 'PR' && (
                      <div className="tools">
                        {preview?.state === 'success' && preview.url ? (
                          <a className="underline" target="_blank" rel="noreferrer" href={preview.url}>
                            プレビュー
                          </a>
                        ) : (
                          <small>
                            {preview?.state === 'failure' ? 'ビルド失敗' : 'プレビュー未確認'}
                          </small>
                        )}
                        {production?.state === 'success' && <small>本番デプロイ成功</small>}
                      </div>
                    )}
                  </div>
                  {r.url && isOwner() && (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        save({
                          kind: 'note',
                          project: p.id,
                          id: uid(),
                          name: r.label.slice(0, 255),
                          shape: 'link',
                          url: r.url,
                          x: 32 + j * 10,
                          y: 32 + j * 10,
                          w: 232,
                          h: 130,
                        })
                      }
                    >
                      メモに追加
                    </Button>
                  )}
                  {r.action && session.actions && (
                    <Button variant="secondary" onClick={() => ask({ row: r, i, op: uid() })}>
                      {r.action === 'merge' ? 'マージを確認' : '再デプロイを確認'}
                    </Button>
                  )}
                </div>
              )
            })}
          </section>
        )
      })}
      {action && (
        <Form
          title={action.row.action === 'merge' ? 'マージの確認' : '再デプロイの確認'}
          action={action.row.action === 'merge' ? 'マージする' : '再デプロイする'}
          close={() => ask(undefined)}
          submit={async () => {
            const { row, i, op } = action
            const result = await post<{ outcome: string }>('services/' + i.id + '/execute', {
              op,
              version: i.version,
              id: row.id,
              action: row.action,
              sha: row.sha,
              base: row.base || row.environment,
              checks: row.checks || '',
              confirmed: true,
            })
            set({})
            show({ [i.id]: result.outcome })
          }}
        >
          <p>
            {action.i.target}　{action.row.label}
          </p>
          <p>
            {action.row.branch} → {action.row.base || action.row.environment}
          </p>
          <p>{action.row.sha}</p>
          <p>{action.row.checks}</p>
        </Form>
      )}
    </>
  )
}
