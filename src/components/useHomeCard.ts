'use client'

import { useCallback, useEffect, useState } from 'react'

type Read<T> = (signal: AbortSignal) => Promise<T>

export function useCard<T>(read: Read<T> | null) {
  const [version, refresh] = useState(0)
  const [result, setResult] = useState<{ read: Read<T>; version: number; data?: T; error?: true }>()
  useEffect(() => {
    if (!read) return
    const controller = new AbortController()
    // A synchronous remount can cancel this effect before any request leaves the page.
    const { signal } = controller
    queueMicrotask(async () => {
      if (signal.aborted) return
      try {
        const data = await read(signal)
        if (!signal.aborted) setResult({ read, version, data })
      } catch {
        if (!signal.aborted) setResult({ read, version, error: true })
      }
    })
    return () => controller.abort()
  }, [read, version])
  const current = read && result?.read === read && result.version === version ? result : null
  const retry = useCallback(() => refresh(n => n + 1), [])
  return { data: current?.data, error: current?.error, retry }
}
