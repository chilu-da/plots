import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commitDetail, branchDetail } from '../server/github-detail.ts'

const sha = 'a'.repeat(40)
const row = {
  sha,
  commit: {
    message: '変更の要約\n\n理由\n\n補足',
    author: { name: '作成担当', email: 'omit@example.test', date: '2026-12-01T04:02:00Z' },
    committer: { name: '統合担当', date: '2026-12-02T00:00:00Z' },
  },
  stats: { additions: 3, deletions: 1 },
  files: [
    {
      filename: 'new.ts',
      previous_filename: 'old.ts',
      status: 'renamed',
      additions: 3,
      deletions: 1,
      patch: '@@\n-old\n+new',
    },
    { filename: 'app.png', status: 'added', additions: 0, deletions: 0 },
  ],
}
test('コミットの本文と日時を保ち、変更行・改名・バイナリと匿名表示を区別', () => {
  const d = commitDetail(row)
  assert.equal(d.title, '変更の要約')
  assert.equal(d.body, '理由\n\n補足')
  assert.deepEqual(d.facts, [
    ['SHA', sha],
    ['作成者', '作成担当'],
    ['コミットした人', '統合担当'],
    ['変更行', '+3 / −1'],
  ])
  assert.equal(d.authoredAt, row.commit.author.date)
  assert.equal(d.committedAt, row.commit.committer.date)
  assert.equal(d.changes![0].previousName, 'old.ts')
  assert.equal(d.changes![0].status, '名前変更')
  assert.equal(d.changes![1].patch, undefined)
  assert(!JSON.stringify(d).includes('omit@example.test'))
  const sparse = commitDetail({
    sha,
    commit: { message: '空のコミット', author: { date: 'invalid' } },
    files: [],
  })
  assert.equal(sparse.authoredAt, undefined)
  assert.deepEqual(sparse.facts, [['SHA', sha]])
  assert.deepEqual(sparse.changes, [])
})
test('プレビューで開く変更ファイル数・各差分長・応答全体に上限', () => {
  const d = commitDetail({
    sha,
    files: Array.from({ length: 130 }, (_, i) => ({
      filename: 'src/' + i + '.ts',
      patch: 'X'.repeat(7000),
    })),
  })
  assert.equal(d.files!.length, 100)
  assert.equal(d.hasMoreFiles, true)
  assert.equal(commitDetail({ sha, files: row.files }, true).hasMoreFiles, true)
  assert.equal(Math.max(...d.changes!.map((x) => x.patch?.length || 0)), 6000)
  assert.equal(
    d.changes!.reduce((n, f) => n + (f.patch?.length || 0), 0),
    48000,
  )
  assert(d.changes!.every((f) => f.truncated))
})
test('ブランチの先頭コミット・保護・必須チェックを実際の値で表示', () => {
  const d = branchDetail({
    name: 'feature/sample',
    protected: true,
    commit: row,
    protection: { required_status_checks: { contexts: ['lint', 'build'] } },
  })
  assert.equal(d.headSha, sha)
  assert.equal(d.body, row.commit.message)
  assert.equal(d.authoredAt, row.commit.author.date)
  assert.deepEqual(d.facts.slice(0, 3), [
    ['ブランチ保護', 'あり'],
    ['必須チェック', 'lint、build'],
    ['先頭のコミット', sha],
  ])
  assert.deepEqual(branchDetail({ name: 'sparse' }).facts, [])
  assert.equal(branchDetail({ name: 'sparse', commit: { sha: 'bad' } }).headSha, undefined)
})
