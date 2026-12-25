const symbols = {
  light: '/assets/brand/plot-light.svg',
  dark: '/assets/brand/plot-dark.svg',
}

export function updateSystemFavicon(dark: boolean) {
  document
    .querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]')
    ?.setAttribute('href', dark ? symbols.dark : symbols.light)
}

export function Brand({ size = 30 }: { size?: number }) {
  return (
    <span className="plot-brand">
      <img
        className="plot-symbol plot-symbol-light"
        src={symbols.light}
        width={size}
        height={size}
        alt=""
      />
      <img
        className="plot-symbol plot-symbol-dark"
        src={symbols.dark}
        width={size}
        height={size}
        alt=""
      />
      <span>Plot</span>
    </span>
  )
}
