import type { services } from './model.ts'
export type Service = keyof typeof services
export type Resource = { name: string; target: string; detail?: string }
export type ResourcePage = { items: Resource[]; next?: string }
export type ChangedFile = {
  name: string
  previousName?: string
  status?: string
  additions?: number
  deletions?: number
  patch?: string
  truncated?: boolean
}
export type ServiceDetail = {
  title: string
  body?: string
  facts: [string, string][]
  files?: string[]
  changes?: ChangedFile[]
  hasMoreFiles?: boolean
  authoredAt?: string
  committedAt?: string
  headSha?: string
  checks?: string
  action?: 'merge'
  sha?: string
  base?: string
}

export type FigmaNode = { id: string; name: string; type: string; children: FigmaNode[] }
export type FigmaTree = { name: string; pages: FigmaNode[]; truncated: boolean }
