import { strict as assert } from 'node:assert'
import test from 'node:test'
import { normalizeLegacySettingsPath } from '../src/settings-route.ts'

test('旧ワークスペース権限URLだけを一般設定へ戻す', () => {
  for (const path of [
    '/settings/permissions',
    '/settings/permissions/',
    '/settings/permissions?legacy=1',
    '/settings/permissions/detail?legacy=1',
  ]) assert.equal(normalizeLegacySettingsPath(path), '/settings')
})

test('プロジェクトメンバー・共有・他の設定パスを変更しない', () => {
  for (const path of [
    '/projects',
    '/settings',
    '/settings/account',
    '/settings/permissions-other',
    '/settings/permissionsother/detail',
    '/settings/connections?provider=github',
    '/p/project-id/members',
    '/p/project-id/settings',
    '/share/token/members',
    '/shared/token/members',
  ]) assert.equal(normalizeLegacySettingsPath(path), path)
})
