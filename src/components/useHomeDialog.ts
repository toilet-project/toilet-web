'use client'

import { useLayoutEffect, useRef } from 'react'

export function useHomeDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  // Close while still attached. Removing an open dialog before close() loses the trigger's focus.
  useLayoutEffect(() => {
    const element = dialog.current!
    const overflow = document.body.style.overflow
    element.showModal()
    document.body.style.overflow = 'hidden'
    return () => {
      element.close()
      document.body.style.overflow = overflow
    }
  }, [])
  return dialog
}
