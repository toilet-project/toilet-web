// A list, its prefetch and a marker click can need different subsets of the same
// page. Share just the overlapping keys and let each caller cancel independently.
type Flight<T> = {
  promise: Promise<T>
  controller: AbortController
  consumers: number
  settled: boolean
}

function consume<T>(flight: Flight<T>, signal: AbortSignal): Promise<T> {
  flight.consumers++
  return new Promise<T>((resolve, reject) => {
    let released = false
    function release() {
      if (released) return
      released = true
      signal.removeEventListener('abort', abort)
      if (--flight.consumers === 0 && !flight.settled) flight.controller.abort()
    }
    function abort() { release(); reject(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
    flight.promise.then(resolve, reject).finally(release)
    if (signal.aborted) abort()
  })
}

export function createMapRequestPool<T>() {
  const pending = new Map<string, Flight<T>>()
  return async (keys: string[], signal: AbortSignal, load: (missing: string[], signal: AbortSignal) => Promise<T>) => {
    signal.throwIfAborted()
    const flights = new Set<Flight<T>>()
    const missing: string[] = []
    for (const key of keys) {
      const current = pending.get(key)
      if (current && !current.controller.signal.aborted) flights.add(current)
      else missing.push(key)
    }
    if (missing.length) {
      const controller = new AbortController()
      const flight: Flight<T> = { controller, consumers: 0, settled: false,
        promise: load(missing, controller.signal).finally(() => {
          flight.settled = true
          for (const key of missing) if (pending.get(key) === flight) pending.delete(key)
        }) }
      for (const key of missing) pending.set(key, flight)
      flights.add(flight)
    }
    if (flights.size === 1) return [await consume(flights.values().next().value!, signal)]
    // On a partial failure, release this caller's other transports immediately.
    const stop = new AbortController()
    const active = AbortSignal.any([signal, stop.signal])
    try { return await Promise.all([...flights].map(flight => consume(flight, active))) }
    finally { stop.abort() }
  }
}
