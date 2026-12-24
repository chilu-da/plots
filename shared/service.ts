export type Remote = {
  type: string
  label: string
  url?: string
  state?: string
  sha?: string
  mergeSha?: string
  branch?: string
  base?: string
  date?: string
  id?: string
  checks?: string
  environment?: string
  action?: 'merge' | 'retry'
}
export function match(row: Remote, deploys: Remote[]) {
  const match = (env: string, sha?: string) =>
    sha && /^[0-9a-f]{40}$/i.test(sha)
      ? deploys.find((d) => d.environment === env && d.sha === sha)
      : undefined
  return { preview: match('preview', row.sha), production: match('production', row.mergeSha) }
}
