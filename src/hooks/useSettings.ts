import { useState, useEffect, useCallback } from 'react'
import type { AppSettings } from '@/types'

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    window.api.settings.get().then((s) => {
      setSettings(s)
      setLoading(false)
    })
  }, [])

  const update = useCallback(async (updates: Partial<AppSettings>) => {
    const updated = await window.api.settings.update(updates)
    setSettings(updated)
    return updated
  }, [])

  return { settings, loading, update }
}
