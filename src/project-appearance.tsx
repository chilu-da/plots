import { useState } from 'react'
import {
  FolderOpen,
  Briefcase,
  Code,
  Globe,
  Palette,
  PenNib,
  BookOpen,
  GraduationCap,
  Lightbulb,
  Rocket,
  MusicNotes,
  Camera,
  Headphones,
  Terminal,
  Database,
  Stack,
  SquaresFour,
  Calendar,
  Monitor,
  DeviceMobile,
  Cube,
  Star,
  Flag,
  Coffee,
  House,
  Users,
  User,
  Heart,
  ChartBar,
  ChartLineUp,
  Wallet,
  ShoppingCart,
  Storefront,
  ForkKnife,
  Bicycle,
  Car,
  Airplane,
  Train,
  MapPin,
  Compass,
  GameController,
  PuzzlePiece,
  Wrench,
  Gear,
  Cloud,
  Lightning,
  ShieldCheck,
  Lock,
  ChatCircle,
  Envelope,
  NotePencil,
  ListChecks,
  FileText,
  FilmStrip,
  VideoCamera,
  Microphone,
  Image,
  PaintBrush,
  PencilSimple,
  FigmaLogo,
  GithubLogo,
  Browsers,
  DesktopTower,
  Cpu,
  Robot,
  Flask,
  Atom,
  MathOperations,
  GlobeHemisphereWest,
  Leaf,
  Tree,
  Sun,
  Moon,
  Mountains,
  Flower,
  Trophy,
  Target,
  Clock,
  Package,
  Buildings,
  Megaphone,
  HandHeart,
  X,
  Check,
  type Icon,
} from '@phosphor-icons/react'
const icons = {
  FolderOpen,
  Briefcase,
  Code,
  Globe,
  Palette,
  PenNib,
  BookOpen,
  GraduationCap,
  Lightbulb,
  Rocket,
  MusicNotes,
  Camera,
  Headphones,
  Terminal,
  Database,
  Stack,
  SquaresFour,
  Calendar,
  Monitor,
  DeviceMobile,
  Cube,
  Star,
  Flag,
  Coffee,
  House,
  Users,
  User,
  Heart,
  ChartBar,
  ChartLineUp,
  Wallet,
  ShoppingCart,
  Storefront,
  ForkKnife,
  Bicycle,
  Car,
  Airplane,
  Train,
  MapPin,
  Compass,
  GameController,
  PuzzlePiece,
  Wrench,
  Gear,
  Cloud,
  Lightning,
  ShieldCheck,
  Lock,
  ChatCircle,
  Envelope,
  NotePencil,
  ListChecks,
  FileText,
  FilmStrip,
  VideoCamera,
  Microphone,
  Image,
  PaintBrush,
  PencilSimple,
  FigmaLogo,
  GithubLogo,
  Browsers,
  DesktopTower,
  Cpu,
  Robot,
  Flask,
  Atom,
  MathOperations,
  GlobeHemisphereWest,
  Leaf,
  Tree,
  Sun,
  Moon,
  Mountains,
  Flower,
  Trophy,
  Target,
  Clock,
  Package,
  Buildings,
  Megaphone,
  HandHeart,
}
import type { Item } from '../shared/model'
import { Input } from './components/ui/input'
import './project-appearance.css'

const catalog = [
  ['FolderOpen', 'フォルダ 書類 folder'],
  ['Briefcase', '仕事 ビジネス work'],
  ['Code', 'コード プログラミング'],
  ['Globe', 'ウェブ 世界 web'],
  ['Palette', 'デザイン 色 design'],
  ['PenNib', 'ペン イラスト drawing'],
  ['BookOpen', '本 学習 study'],
  ['GraduationCap', '学校 教育 school'],
  ['Lightbulb', 'アイデア 企画 idea'],
  ['Rocket', 'ロケット 開発 launch'],
  ['MusicNotes', '音楽 music'],
  ['Camera', '写真 photo'],
  ['Headphones', '音声 audio'],
  ['Terminal', 'ターミナル console'],
  ['Database', 'データ database'],
  ['Stack', 'レイヤー layer'],
  ['SquaresFour', 'グリッド grid'],
  ['Calendar', '日程 calendar'],
  ['Monitor', 'パソコン computer'],
  ['DeviceMobile', 'スマホ mobile'],
  ['Cube', '箱 立体 box'],
  ['Star', '星 favorite'],
  ['Flag', '旗 目標 flag'],
  ['Coffee', 'カフェ coffee'],
  ['House', '家 home'],
  ['Users', 'チーム team'],
  ['User', '人 personal'],
  ['Heart', 'ハート heart'],
  ['ChartBar', '分析 グラフ chart'],
  ['ChartLineUp', '成長 売上 chart'],
  ['Wallet', '財布 お金 finance'],
  ['ShoppingCart', '買い物 store'],
  ['Storefront', '店舗 shop'],
  ['ForkKnife', '飲食 restaurant'],
  ['Bicycle', '自転車 bicycle'],
  ['Car', '車 car'],
  ['Airplane', '飛行機 travel'],
  ['Train', '電車 train'],
  ['MapPin', '位置 場所 map'],
  ['Compass', 'コンパス compass'],
  ['GameController', 'ゲーム game'],
  ['PuzzlePiece', 'パズル piece'],
  ['Wrench', '工具 tool'],
  ['Gear', '歯車 設定 gear'],
  ['Cloud', 'クラウド cloud'],
  ['Lightning', '稲妻 energy'],
  ['ShieldCheck', 'セキュリティ security'],
  ['Lock', '鍵 lock'],
  ['ChatCircle', '会話 chat'],
  ['Envelope', 'メール mail'],
  ['NotePencil', 'メモ note'],
  ['ListChecks', 'タスク todo'],
  ['FileText', '文書 document'],
  ['FilmStrip', '映像 movie'],
  ['VideoCamera', '動画 video'],
  ['Microphone', 'マイク mic'],
  ['Image', '画像 picture'],
  ['PaintBrush', 'ブラシ art'],
  ['PencilSimple', '鉛筆 pencil'],
  ['FigmaLogo', 'Figma デザイン'],
  ['GithubLogo', 'GitHub リポジトリ'],
  ['Browsers', 'ブラウザ browser'],
  ['DesktopTower', 'デスクトップ desktop'],
  ['Cpu', '半導体 processor'],
  ['Robot', 'AI ロボット robot'],
  ['Flask', '実験 science'],
  ['Atom', '科学 physics'],
  ['MathOperations', '数学 math'],
  ['GlobeHemisphereWest', '地球 earth'],
  ['Leaf', '自然 環境 nature'],
  ['Tree', '木 tree'],
  ['Sun', '太陽 sun'],
  ['Moon', '月 moon'],
  ['Mountains', '山 mountain'],
  ['Flower', '花 flower'],
  ['Trophy', '賞 trophy'],
  ['Target', '目標 target'],
  ['Clock', '時間 time'],
  ['Package', '梱包 package'],
  ['Buildings', '建物 company'],
  ['Megaphone', '宣伝 marketing'],
  ['HandHeart', '支援 support'],
] as const satisfies readonly (readonly [keyof typeof icons, string])[]
const byName = new Map<string, (typeof catalog)[number]>(catalog.map((entry) => [entry[0], entry]))
const presets = [
  '#66A2DE',
  '#B39BE3',
  '#66DE84',
  '#DEC066',
  '#DE6666',
  '#DE9B66',
  '#DE9BC0',
  '#66DEDE',
  '#737475',
]
const validColor = (v?: string) => !!v && /^#[0-9a-f]{6}$/i.test(v)
function ink(hex: string) {
  const rgb = hex
    .slice(1)
    .match(/../g)!
    .map((v) => parseInt(v, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722 > 0.179 ? '#1F2021' : '#FFFFFF'
}
export function ProjectMark({
  item,
  size = 24,
}: {
  item: Pick<Item, 'projectIcon' | 'projectColor'> & Partial<Pick<Item, 'kind'>>
  size?: number
}) {
  const Mark = icons[
    byName.get(item.projectIcon || '')?.[0] ||
      (item.kind === 'file'
        ? 'FileText'
        : item.kind === 'task'
          ? 'ListChecks'
          : item.kind === 'note'
            ? 'NotePencil'
            : item.kind === 'connection'
              ? 'Globe'
              : 'FolderOpen')
  ] as Icon
  const color = validColor(item.projectColor) ? item.projectColor! : undefined
  return (
    <span
      className="project-mark"
      aria-hidden="true"
      style={{
        width: size + 6,
        height: size + 6,
        ...(color ? { backgroundColor: color, color: ink(color) } : {}),
      }}
    >
      <Mark size={size} />
    </span>
  )
}
export function ProjectAppearance({
  item,
}: {
  item: Pick<Item, 'projectIcon' | 'projectColor'> & Partial<Pick<Item, 'kind'>>
}) {
  const [symbol, setSymbol] = useState(
    byName.has(item.projectIcon || '')
      ? item.projectIcon!
      : item.kind === 'file'
        ? 'FileText'
        : item.kind === 'task'
          ? 'ListChecks'
          : item.kind === 'note'
            ? 'NotePencil'
            : item.kind === 'connection'
              ? 'Globe'
              : 'FolderOpen',
  )
  const [color, setColor] = useState(item.projectColor || '')
  const [query, search] = useState('')
  const [expanded, setExpanded] = useState(false)
  const filtered = catalog.filter(([name, words]) =>
    (name + ' ' + words)
      .normalize('NFKC')
      .toLowerCase()
      .includes(query.normalize('NFKC').trim().toLowerCase()),
  )
  const hex = validColor(color) ? color.toUpperCase() : undefined
  return (
    <fieldset className="project-appearance">
      <legend>アイコンとカラー</legend>
      <button
        type="button"
        className="appearance-preview"
        aria-label="アイコンとカラーを変更"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <ProjectMark item={{ projectIcon: symbol, projectColor: hex }} size={30} />
      </button>
      <input type="hidden" name="projectIcon" value={symbol} />
      <input type="hidden" name="projectColor" value={hex || ''} />
      {expanded && (
        <div className="appearance-options">
          <Input
            type="search"
            aria-label="アイコンを検索"
            placeholder="検索"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault()
            }}
          />
          <div className="project-symbol-grid" role="group" aria-label="アイコン一覧">
            {filtered.map(([name, words]) => {
              const Mark = icons[name] as Icon
              const label = words.split(' ')[0]
              return (
                <button
                  type="button"
                  data-dirty
                  key={name}
                  aria-label={label + ' (' + name + ')'}
                  aria-pressed={name === symbol}
                  onClick={() => setSymbol(name)}
                >
                  <Mark size={22} />
                </button>
              )
            })}
          </div>
          {!filtered.length && <small>一致するアイコンはありません</small>}
          <div className="project-swatches" role="group" aria-label="プリセットカラー">
            <button
              type="button"
              data-dirty
              aria-label="カラーなし"
              aria-pressed={!color}
              onClick={() => setColor('')}
            >
              <X size={18} />
            </button>
            {presets.map((c) => (
              <button
                type="button"
                data-dirty
                key={c}
                title={c}
                aria-label={c}
                aria-pressed={hex === c}
                style={{ backgroundColor: c, color: ink(c) }}
                onClick={() => setColor(c)}
              >
                {hex === c && <Check size={18} />}
              </button>
            ))}
            <input
              type="color"
              className="appearance-color-well"
              aria-label="カラーピッカー"
              value={hex || '#66A2DE'}
              data-custom={!!hex && !presets.includes(hex)}
              onChange={(e) => setColor(e.target.value.toUpperCase())}
            />
          </div>
        </div>
      )}
    </fieldset>
  )
}
