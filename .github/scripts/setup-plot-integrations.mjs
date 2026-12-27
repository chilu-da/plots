import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'

// Execute only after the existing pinned chilu.dev preflight succeeded, within
// the same serialized deployment. Never rotate or print a credential.
export async function initializeIntegrationKey(env, request = fetch) {
  const account = env.DESTINATION_ACCOUNT_ID
  const storage = env.DESTINATION_STORAGE_ID
  const worker = env.EXPECTED_WORKER_ID
  if (env.RELEASE_OPERATION !== 'update' ||
      account !== env.EXPECTED_ACCOUNT_ID || storage !== env.EXPECTED_STORAGE_ID ||
      !/^[a-f0-9]{32}$/.test(account || '') ||
      !/^[a-f0-9]{32}$/.test(worker || '') ||
      account === 'e8e79c1a939bb7254e5f5f210626ddef' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(storage || '') ||
      storage === 'aabb1afb-b9c9-4f17-8d5c-19848d0c87d2' ||
      env.PLOT_WORKSPACE_ID !== env.EXPECTED_WORKSPACE_ID ||
      !env.CLOUDFLARE_API_TOKEN)
    throw new Error('Integration setup requires the verified published Plot account and database')
  const base = 'https://api.cloudflare.com/client/v4/accounts/' + account
  const api = async (path, init = {}, allowNull = false) => {
    const response = await request(base + path, {
      ...init, headers: { Authorization: 'Bearer ' + env.CLOUDFLARE_API_TOKEN, 'Content-Type': 'application/json' }
    })
    const data = await response.json().catch(() => null)
    if (!response.ok || data?.success !== true ||
        !(Array.isArray(data.errors) && data.errors.length === 0 || allowNull && data.errors === null && data.messages === null))
      throw new Error('Integration setup request failed at the verified destination (HTTP ' + response.status + ')')
    return data.result
  }
  const identity = await api('/workers/workers/plot', {}, true)
  if (identity?.id !== worker || identity?.name !== 'plot' ||
      !identity.references?.domains?.some(d => d.hostname === 'plot.chilu.dev'))
    throw new Error('Plot Worker identity changed')
  const readBindings = async () => {
    const settings = await api('/workers/scripts/plot/settings')
    if (!Array.isArray(settings?.bindings) || settings.bindings.filter(b => b.name === 'DB' && b.type === 'd1' && (b.database_id ?? b.id) === storage).length !== 1)
      throw new Error('Plot database binding changed')
    return settings.bindings
  }
  const present = bindings => {
    const keys = bindings.filter(b => b.name === 'INTEGRATION_KEY')
    if (keys.length && (keys.length !== 1 || keys[0].type !== 'secret_text')) throw new Error('Existing integration key must be preserved and reviewed')
    return keys.length === 1
  }
  if (present(await readBindings())) return 'existing'
  const query = await api('/d1/database/' + storage + '/query', {
    method: 'POST', body: JSON.stringify({ sql: 'SELECT (SELECT COUNT(*) FROM credentials) AS credentials, (SELECT COUNT(*) FROM uploads) AS uploads', params: [] })
  })
  const row = query?.[0]?.results?.[0]
  if (query?.length !== 1 || query[0].success !== true || query[0].results.length !== 1 ||
      row?.credentials !== 0 || row?.uploads !== 0)
    throw new Error('Existing encrypted integration or upload data requires preservation of its original key')
  if (present(await readBindings())) return 'existing'
  await api('/workers/scripts/plot/secrets', {
    method: 'PUT', body: JSON.stringify({ name: 'INTEGRATION_KEY', type: 'secret_text', text: randomBytes(32).toString('base64url') })
  })
  if (!present(await readBindings())) throw new Error('Integration key write requires manual verification')
  return 'created'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await initializeIntegrationKey(process.env)
  console.log(result === 'created' ? 'Plot integration key initialized.' : 'Existing Plot integration key preserved.')
}
