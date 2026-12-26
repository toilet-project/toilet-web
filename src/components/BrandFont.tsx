'use client'

import { useEffect } from 'react'
import { preinit } from 'react-dom'

// Load the existing wordmark font after hydration. A remote CSS @import
// blocks first paint and delays the scripts that mount the interactive map.
export function BrandFont() {
  useEffect(() => {
    preinit('https://fonts.googleapis.com/css2?family=Jua&display=swap', { as: 'style', fetchPriority: 'low' })
  }, [])
  return null
}
