import type { CardChange, StoryCard } from '@/types'

function safeJson(text: string): Record<string, unknown> {
  try { return JSON.parse(text) } catch { return {} }
}

function flattenPatch(patch: Record<string, unknown>): { path: string; newVal: unknown }[] {
  const out: { path: string; newVal: unknown }[] = []
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [sk, sv] of Object.entries(v as Record<string, unknown>)) {
        out.push({ path: `${k}.${sk}`, newVal: sv })
      }
    } else {
      out.push({ path: k, newVal: v })
    }
  }
  return out
}

function getPath(obj: Record<string, unknown>, path: string): unknown {
  const [a, b] = path.split('.')
  const v = obj[a]
  if (b && v && typeof v === 'object') return (v as Record<string, unknown>)[b]
  return b ? undefined : v
}

export function FieldDiff({ card, change }: { card: StoryCard | undefined; change: CardChange }) {
  if (change.action === 'create') {
    return (
      <div className="space-y-1 text-xs">
        <p className="font-medium text-primary">新建卡片 · {change.card}（{change.type}）</p>
        <pre className="max-h-40 overflow-auto rounded bg-secondary/40 p-2">
          {JSON.stringify(change.content, null, 2)}
        </pre>
      </div>
    )
  }

  const oldObj = card ? safeJson(card.content) : {}
  const rows = flattenPatch(change.patch ?? {})

  return (
    <div className="text-xs">
      <p className="mb-1 font-medium">更新 · {change.card}</p>
      <table className="w-full border-collapse">
        <tbody>
          {rows.map((r) => {
            const oldVal = getPath(oldObj, r.path)
            return (
              <tr key={r.path} className="border-b border-border/50">
                <td className="w-1/4 py-1 pr-2 align-top text-muted-foreground">{r.path}</td>
                <td className="w-[37.5%] py-1 pr-2 align-top text-muted-foreground line-through">
                  {oldVal == null || oldVal === '' ? '（空）' : String(oldVal)}
                </td>
                <td className="w-[37.5%] py-1 align-top text-primary">{String(r.newVal)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {change.note && <p className="mt-1 text-muted-foreground">{change.note}</p>}
    </div>
  )
}
