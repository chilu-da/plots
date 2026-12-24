import type { services } from './model.ts'
export type Service = keyof typeof services
export type Resource = { name: string; target: string; detail?: string }
export type ResourcePage = { items: Resource[]; next?: string }
export type ServiceDetail = {
  title: string
  body?: string
  facts: [string, string][]
  files?: string[]
  checks?: string
  action?: 'merge'
  sha?: string
  base?: string
}

export type FigmaNode = { id: string; name: string; type: string; children: FigmaNode[] }
export type FigmaTree = { name: string; pages: FigmaNode[]; truncated: boolean }
