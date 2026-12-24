import type { services } from './model.ts'
export type Service = keyof typeof services
export type Resource = { name: string; target: string; detail?: string }
export type ResourcePage = { items: Resource[]; next?: string }
export type ServiceDetail = {
  title: string
  body?: string
  facts: [string, string][]
  files?: string[]
  merge?: { sha: string; base: string; branch: string; checks: string }
}
