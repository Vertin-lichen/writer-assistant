import { useState, useEffect, useCallback } from 'react'
import type { Workspace, WorkspacePolicies } from '@/types'
import { DEFAULT_WORKSPACE_ID } from '@/types'

export function useWorkspace() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [currentWorkspace, setCurrentWorkspace] = useState<Workspace | null>(null)

  const loadWorkspaces = useCallback(async () => {
    const list = await window.api.workspaces.list()
    setWorkspaces(list)
    const settings = await window.api.settings.get()
    const curId = settings.currentWorkspaceId || DEFAULT_WORKSPACE_ID
    const cur = list.find((w) => w.id === curId) || list.find((w) => w.id === DEFAULT_WORKSPACE_ID) || list[0] || null
    setCurrentWorkspace(cur)
  }, [])

  useEffect(() => {
    loadWorkspaces()
  }, [loadWorkspaces])

  const switchWorkspace = useCallback(async (ws: Workspace) => {
    await window.api.settings.update({ currentWorkspaceId: ws.id })
    setCurrentWorkspace(ws)
  }, [])

  const createWorkspace = useCallback(async (name: string, novelTitle?: string) => {
    const ws = await window.api.workspaces.create(name, novelTitle)
    setWorkspaces((prev) => [ws, ...prev])
    await window.api.settings.update({ currentWorkspaceId: ws.id })
    setCurrentWorkspace(ws)
    return ws
  }, [])

  const updatePolicies = useCallback(async (id: string, policies: Partial<WorkspacePolicies>) => {
    const ws = await window.api.workspaces.updatePolicies(id, policies)
    setWorkspaces((prev) => prev.map((w) => (w.id === id ? ws : w)))
    if (currentWorkspace?.id === id) setCurrentWorkspace(ws)
    return ws
  }, [currentWorkspace])

  const renameWorkspace = useCallback(async (id: string, name: string) => {
    const ws = await window.api.workspaces.rename(id, name)
    setWorkspaces((prev) => prev.map((w) => (w.id === id ? ws : w)))
    if (currentWorkspace?.id === id) setCurrentWorkspace(ws)
    return ws
  }, [currentWorkspace])

  const duplicateWorkspace = useCallback(async (id: string, newName?: string) => {
    const ws = await window.api.workspaces.duplicate(id, newName)
    if (ws) setWorkspaces((prev) => [ws, ...prev])
    return ws
  }, [])

  const deleteWorkspace = useCallback(async (id: string) => {
    const ok = await window.api.workspaces.delete(id)
    if (ok) {
      setWorkspaces((prev) => prev.filter((w) => w.id !== id))
      // 删的是当前工作区 → 切回默认
      if (currentWorkspace?.id === id) {
        const def = await window.api.workspaces.list()
        const fallback = def.find((w) => w.id === DEFAULT_WORKSPACE_ID) || def[0] || null
        if (fallback) await switchWorkspace(fallback)
        else setCurrentWorkspace(null)
      }
    }
    return ok
  }, [currentWorkspace, switchWorkspace])

  return {
    workspaces,
    currentWorkspace,
    loadWorkspaces,
    switchWorkspace,
    createWorkspace,
    updatePolicies,
    renameWorkspace,
    duplicateWorkspace,
    deleteWorkspace,
  }
}
