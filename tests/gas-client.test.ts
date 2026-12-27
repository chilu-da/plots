import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createHash, randomUUID } from 'node:crypto'
test('GASクライアント: 送信先を分離し、再試行しても複製せず、トリガーでのみ同期日時を記録する', () => {
  const values = new Map<string, string>(),
    files = new Map<string, any>(),
    triggers: string[] = [],
    logs: string[] = [],
    finishes: boolean[] = []
  const digest = (v: any) =>
    Array.from(
      createHash('sha256')
        .update(typeof v === 'string' ? v : Buffer.from(v))
        .digest(),
    )
  const hash = (s: string) => createHash('sha256').update(s).digest('hex')
  const original = 'hello',
    entity = randomUUID(),
    originalHash = hash(original)
  let ack = false,
    drop = true,
    imports = 0,
    remoteHash = originalHash,
    rootId = '',
    fid = ''
  const blob = (s: any) => ({ getBytes: () => Array.from(typeof s === 'string' ? Buffer.from(s) : s) })
  const context = {
    Utilities: {
      DigestAlgorithm: { SHA_256: 1 },
      getUuid: randomUUID,
      newBlob: blob,
      computeDigest: (_: any, v: any) => digest(v),
      base64EncodeWebSafe: (x: any) => Buffer.from(x).toString('base64url'),
      base64Encode: (x: any) => Buffer.from(x).toString('base64'),
      base64Decode: (s: string) => Array.from(Buffer.from(s, 'base64')),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => values.get(k),
        setProperty: (k: string, v: string) => values.set(k, v),
        deleteProperty: (k: string) => values.delete(k),
      }),
    },
    console: { log: (s: string) => logs.push(s) },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }),
    },
    ScriptApp: {
      getOAuthToken: () => 'drive-only-test',
      getProjectTriggers: () => triggers.map((x) => ({ getHandlerFunction: () => x })),
      newTrigger: (x: string) => ({
        timeBased: () => ({
          everyMinutes: (i: number) => ({
            create: () => {
              assert.equal(i, 5)
              triggers.push(x)
            },
          }),
        }),
      }),
    },
    Drive: {
      Files: {
        generateIds: () => ({ ids: [randomUUID()] }),
        create: (m: any, b: any) => {
          assert.ok(!files.has(m.id))
          if (b) fid = m.id
          else rootId = m.id
          files.set(m.id, {
            ...m,
            ownedByMe: true,
            parents: m.parents || ['privateRootId'],
            ...(b ? { sha256Checksum: originalHash, size: original.length, bytes: original } : {}),
          })
          return m
        },
        get: (id: string) => files.get(id),
      },
    },
    UrlFetchApp: {
      fetch: (str: string, opts: any) => {
        assert.equal(opts.followRedirects, false)
        const u = new URL(str)
        const result = (code: number, v: any, media = '') => ({
          getResponseCode: () => code,
          getContentText: () => JSON.stringify(v),
          getBlob: () => blob(media),
        })
        if (u.hostname === 'www.googleapis.com') {
          assert.equal(opts.headers.Authorization, 'Bearer drive-only-test')
          assert.match(u.pathname, /^\/drive\/v3\/files\//)
          const m = files.get(u.pathname.split('/').pop()!)
          return result(m ? 200 : 404, m, m?.bytes)
        }
        assert.equal(u.origin, 'https://plot.chilu.dev')
        assert.match(u.pathname, /^\/api\/gas-sync\/[a-z-]+$/)
        assert.equal(opts.headers.Authorization, 'Bearer ' + values.get('PLOT_GAS_TOKEN'))
        const b = JSON.parse(opts.payload)
        assert.equal(b.folder, rootId)
        switch (u.pathname.split('/').pop()) {
          case 'hello':
            return result(200, {})
          case 'pull':
            return result(200, {
              items: ack
                ? []
                : [{ entity, hash: originalHash, name: 'test.txt', bytes: original.length }],
            })
          case 'bytes':
            return result(200, { payload: Buffer.from(original).toString('base64') })
          case 'ack':
            if (drop) {
              drop = false
              return result(503, {})
            }
            ack = true
            return result(200, {})
          case 'mapped':
            return result(200, { items: ack ? [{ entity, hash: remoteHash, driveId: fid }] : [] })
          case 'inbound':
            assert.equal(Buffer.from(b.payload, 'base64').toString(), 'changed')
            remoteHash = b.newHash
            imports++
            return result(200, {})
          case 'finish':
            finishes.push(b.scheduled)
            return result(200, {})
          default:
            throw Error('unexpected operation')
        }
      },
    },
  }
  const c = runInNewContext(
    readFileSync('apps-script/Code.gs', 'utf8') + ';({preparePlotPairing,setupPlotSync,syncPlotDrive})',
    context,
  )
  c.preparePlotPairing()
  assert.equal(values.get('PLOT_GAS_TOKEN')!.length, 43)
  assert.ok(logs.every((x) => !x.includes(values.get('PLOT_GAS_TOKEN')!)))
  assert.throws(() => c.setupPlotSync(), /HTTP 503/)
  assert.equal(triggers.length, 0)
  c.setupPlotSync()
  c.setupPlotSync()
  assert.equal(files.size, 2)
  assert.equal(triggers.length, 1)
  assert.deepEqual(finishes, [false, false])
  Object.assign(files.get(fid), { sha256Checksum: hash('changed'), bytes: 'changed', size: 7 })
  c.syncPlotDrive({ triggerUid: 'scheduled' })
  assert.equal(imports, 1)
  assert.equal(finishes.at(-1), true)
  c.syncPlotDrive({ triggerUid: 'scheduled' })
  assert.equal(imports, 1)
  Object.assign(files.get(fid), { parents: ['unrelated'], sha256Checksum: hash('do not read') })
  c.syncPlotDrive({ triggerUid: 'scheduled' })
  assert.equal(imports, 1)
  files.get(rootId).shared = true
  assert.throws(() => c.syncPlotDrive({ triggerUid: 'scheduled' }), /専用フォルダ/)
})
