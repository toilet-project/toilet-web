/** The button owns the accessible name. Its repeated pictogram is decorative. */
export function createToiletMarkerPin() {
  const pin = document.createElement('span')
  pin.className = 'toilet-marker-pin has-logo'
  pin.setAttribute('aria-hidden', 'true')
  return pin
}

function annotateKakaoImage(image: HTMLImageElement) {
  const src = image.currentSrc || image.src
  const tile = /^https:\/\/mts\d*\.kakaocdn\.net\//i.test(src)
  if (!tile && !/^https:\/\/t\d+\.kakaocdn\.net\//i.test(src)) return

  // The SDK serves high-DPI assets. Use its fixed CSS size without forcing layout.
  for (const key of ['width', 'height'] as const) {
    const pixels = /^([1-9]\d*)px$/.exec(image.style[key])
    if (pixels && !image.hasAttribute(key)) image.setAttribute(key, pixels[1])
  }

  // One labelled map with interactive markers, not a separate description for each tile.
  if (tile && image.getAttribute('alt') === ''
    && !image.matches('[aria-hidden], [role], [tabindex], [aria-label], [aria-labelledby]')
    && !image.closest('a, button, [role="button"], [role="link"]')) {
    image.setAttribute('aria-hidden', 'true')
  }
}

export function trackKakaoMapImages(container: HTMLElement, signal: AbortSignal) {
  container.querySelectorAll('img').forEach(annotateKakaoImage)
  container.addEventListener('load', event => {
    if (event.target instanceof HTMLImageElement) annotateKakaoImage(event.target)
  }, { capture: true, signal })
}
