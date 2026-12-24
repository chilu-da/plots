import { home, snapshot } from './disk.ts'
import { resolve } from 'node:path'
const [command, src, dest] = process.argv.slice(2)
if (command === 'restore' && src && dest) await snapshot(resolve(src), resolve(dest))
else if (command === 'create' && src) await snapshot(home, resolve(src))
else throw Error('pnpm backup create <保存先> または pnpm backup restore <バックアップ> <新しい保存先>')
