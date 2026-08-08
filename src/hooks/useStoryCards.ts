import { useState, useCallback } from 'react'
import type { StoryCard, StoryCardType, CardRevision, CardRevisionMeta } from '@/types'

const CARD_TEMPLATES: Record<StoryCardType, Record<string, string>> = {
  character: { 外貌: '', 衣着: '', 性格: '', 能力: '', 关系: '{}', 当前状态: '{}', 备注: '' },
  scene: { 描述: '', 氛围: '', 所属地区: '', 备注: '' },
  setting: { 设定内容: '', 来源: '', 备注: '' },
  timeline: { 时间: '', 事件: '', 涉及角色: '', 备注: '' },
  item: { 描述: '', 功能: '', 持有者: '', 备注: '' },
}

export function cardTemplateJson(type: StoryCardType): string {
  return JSON.stringify(CARD_TEMPLATES[type] || {}, null, 2)
}

export function useStoryCards(workspaceId: string | undefined) {
  const [cards, setCards] = useState<StoryCard[]>([])
  const [revisions, setRevisions] = useState<Record<string, CardRevision[]>>({})

  const loadCards = useCallback(async () => {
    if (!workspaceId) return setCards([])
    const list = await window.api.storyCards.list(workspaceId)
    setCards(list)
  }, [workspaceId])

  const createCard = useCallback(
    async (type: StoryCardType, name: string, content?: string, revisionMeta?: CardRevisionMeta, aliases?: string) => {
      if (!workspaceId) return null
      const card = await window.api.storyCards.create(
        {
          workspaceId,
          type,
          name,
          aliases: aliases ?? '',
          content: content ?? cardTemplateJson(type),
        },
        revisionMeta,
      )
      setCards((prev) => [card, ...prev])
      return card
    },
    [workspaceId],
  )

  const updateCard = useCallback(
    async (id: string, updates: Partial<StoryCard>, revisionMeta?: CardRevisionMeta) => {
      const card = await window.api.storyCards.update(id, updates, revisionMeta)
      if (card) {
        setCards((prev) => prev.map((c) => (c.id === id ? card : c)))
      }
      return card
    },
    [],
  )

  const deleteCard = useCallback(async (id: string) => {
    await window.api.storyCards.delete(id)
    setCards((prev) => prev.filter((c) => c.id !== id))
    setRevisions((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  const setPinned = useCallback(async (id: string, pinned: boolean) => {
    const card = await window.api.storyCards.setPinned(id, pinned)
    if (card) setCards((prev) => prev.map((c) => (c.id === id ? card : c)))
    return card
  }, [])

  const loadRevisions = useCallback(async (cardId: string) => {
    const list = await window.api.storyCards.revisions(cardId)
    setRevisions((prev) => ({ ...prev, [cardId]: list }))
    return list
  }, [])

  const rollback = useCallback(async (cardId: string, revisionId: string) => {
    const ok = await window.api.storyCards.rollback(cardId, revisionId)
    if (ok) {
      // 刷新卡片与修订历史
      setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c } : c)))
      // 重新拉取该卡片最新内容
      const all = await window.api.storyCards.list(workspaceId || '')
      setCards(all)
      const list = await window.api.storyCards.revisions(cardId)
      setRevisions((prev) => ({ ...prev, [cardId]: list }))
    }
    return ok
  }, [workspaceId])

  return {
    cards,
    revisions,
    loadCards,
    createCard,
    updateCard,
    deleteCard,
    setPinned,
    loadRevisions,
    rollback,
  }
}
