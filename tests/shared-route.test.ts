import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectSettingsHref, projectSettingsBackHref, scopedPath } from '../src/shared-route.ts'

test('プロジェクト設定はフォルダ・選択状態と共有URLを維持し、別の経路へ戻さない', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const id = 'a123'
  try {
    const local = { hash: '#/p/' + id + '/files/folder?preview=doc' }
    Object.defineProperty(globalThis, 'location', { configurable: true, value: local })
    const path = local.hash.slice(1)
    const href = projectSettingsHref(id, path)
    assert.equal(projectSettingsBackHref(id, href.slice(1)), local.hash)
    for (const from of [
      'https://example.com',
      '/projects',
      '/settings',
      '//elsewhere',
      '/files#external',
    ]) {
      assert.equal(
        projectSettingsBackHref(id, '/p/' + id + '/settings?from=' + encodeURIComponent(from)),
        '#/p/' + id + '/overview',
      )
    }
    local.hash = '#/share/aaa-123/tasks?select=task'
    const sharedHref = projectSettingsHref(id, scopedPath(local.hash.slice(1), id))
    assert.match(sharedHref, /^#\/share\/aaa-123\/settings\?/)
    assert.equal(projectSettingsBackHref(id, scopedPath(sharedHref.slice(1), id)), local.hash)
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'location', descriptor)
    else Reflect.deleteProperty(globalThis, 'location')
  }
})
