// The obsolete workspace-only permissions screen should open general settings.
// This does not match project member routes, sharing URLs, or similarly named sections.
export function normalizeLegacySettingsPath(path: string): string {
  return /^\/settings\/permissions(?:[/?]|$)/.test(path) ? '/settings' : path
}
