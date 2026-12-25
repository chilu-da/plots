// A design, FigJam board or prototype is the same linked work when its file key
// matches. A team/project folder is deliberately not a file identity.
export function figmaFileKey(target: string | undefined): string | undefined {
  if (!target) return
  try {
    const u = new URL(target)
    if (!['https://www.figma.com', 'https://figma.com'].includes(u.origin) || u.username || u.password)
      return
    const [, type, key] = u.pathname.split('/')
    if (['file', 'design', 'board', 'proto'].includes(type) && /^[a-zA-Z0-9_-]{1,128}$/.test(key || ''))
      return key
  } catch {}
}
