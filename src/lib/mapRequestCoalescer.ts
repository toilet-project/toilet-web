// Only an explicit success can silence an SDK idle/resize echo. No response
// data is stored here and retries, filter changes and manual reloads still run.
export function createMapRequestCoalescer(now = Date.now) {
  let active: { key: readonly unknown[]; controller: AbortController; promise: Promise<void> } | null = null
  let rendered: { key: readonly unknown[]; until: number } | undefined
  function same(left: readonly unknown[], right: readonly unknown[]) {
    return left.length === right.length && left.every((value, i) => Object.is(value, right[i]))
  }
  return {
    run(key: readonly unknown[], operation: (signal: AbortSignal) => Promise<{ publicExpiresAt?: number } | void>, automatic = false): Promise<void> {
      if (active && !active.controller.signal.aborted && same(key, active.key)) return active.promise
      if (automatic && rendered && now() < rendered.until && same(key, rendered.key)) return Promise.resolve()
      rendered = undefined
      active?.controller.abort()
      const controller = new AbortController()
      const entry = { key: [...key], controller, promise: Promise.resolve() }
      active = entry
      entry.promise = Promise.resolve().then(async () => {
        if (controller.signal.aborted) return
        const result = await operation(controller.signal)
        // Reusing a clipped snapshot must not start a new freshness window.
        // Public fallback responses without one only suppress immediate echoes.
        if (result && active === entry) rendered = { key: entry.key, until: result.publicExpiresAt ?? now() + 1_000 }
      }).finally(() => { if (active === entry) active = null })
      return entry.promise
    },
    cancel() {
      rendered = undefined
      const previous = active
      active = null
      previous?.controller.abort()
    },
  }
}
