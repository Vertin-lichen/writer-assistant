import { useState } from 'react'
import { Plus, Trash2, Code, FormInput } from 'lucide-react'
import type { StoryCardType } from '@/types'
import { CARD_SCHEMAS } from './cardSchema'
import { Button } from '../common/Button'
import { Input } from '../common/Input'

interface Props {
  type: StoryCardType
  initialContent: string
  onSave: (content: string) => void | Promise<void>
  onCancel: () => void
}

function safeParse(text: string): Record<string, unknown> {
  try {
    const o = JSON.parse(text)
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function asText(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

function asRecord(v: unknown): Record<string, string> {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, asText(val)]))
  }
  return {}
}

export function CardFormEditor({ type, initialContent, onSave, onCancel }: Props) {
  const schema = CARD_SCHEMAS[type]
  const [jsonMode, setJsonMode] = useState(false)
  const [fields, setFields] = useState<Record<string, unknown>>(() => safeParse(initialContent))
  const [jsonText, setJsonText] = useState(initialContent)
  const [newFieldName, setNewFieldName] = useState('')
  const [error, setError] = useState('')

  const schemaKeys = schema.map((f) => f.key)
  const customKeys = Object.keys(fields).filter((k) => !schemaKeys.includes(k))

  const setField = (key: string, value: unknown) => setFields((prev) => ({ ...prev, [key]: value }))
  const removeField = (key: string) =>
    setFields((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  const addCustomField = () => {
    const k = newFieldName.trim()
    if (!k || fields[k] !== undefined) return
    setFields((prev) => ({ ...prev, [k]: '' }))
    setNewFieldName('')
  }

  const toggleMode = () => {
    if (!jsonMode) {
      setJsonText(JSON.stringify(fields, null, 2))
      setJsonMode(true)
      setError('')
    } else {
      try {
        const o = JSON.parse(jsonText)
        if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error()
        setFields(o)
        setJsonMode(false)
        setError('')
      } catch {
        setError('JSON 格式有误，无法切回表单')
      }
    }
  }

  const handleSave = async () => {
    const content = jsonMode ? jsonText : JSON.stringify(fields, null, 2)
    try {
      JSON.parse(content)
    } catch {
      setError('JSON 格式有误')
      return
    }
    await onSave(content)
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={toggleMode}>
          {jsonMode ? <><FormInput size={14} className="mr-1" /> 表单模式</> : <><Code size={14} className="mr-1" /> JSON 模式</>}
        </Button>
      </div>

      {jsonMode ? (
        <textarea
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          className="h-72 w-full resize-none rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
        />
      ) : (
        <div className="max-h-80 space-y-3 overflow-y-auto pr-1">
          {schema.map((f) => (
            <FieldRow
              key={f.key}
              label={f.label}
              type={f.type}
              placeholder={f.placeholder}
              keyHint={f.keyHint}
              valueHint={f.valueHint}
              value={fields[f.key]}
              onChange={(v) => setField(f.key, v)}
            />
          ))}

          {customKeys.map((k) => (
            <div key={k}>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs text-muted-foreground">{k}（自定义）</label>
                <button onClick={() => removeField(k)} className="opacity-50 hover:opacity-100">
                  <Trash2 size={12} className="text-destructive" />
                </button>
              </div>
              <textarea
                value={asText(fields[k])}
                onChange={(e) => setField(k, e.target.value)}
                className="h-16 w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm"
              />
            </div>
          ))}

          <div className="flex items-center gap-1.5">
            <Input
              value={newFieldName}
              onChange={(e) => setNewFieldName(e.target.value)}
              placeholder="新字段名"
              className="w-40"
              onKeyDown={(e) => e.key === 'Enter' && addCustomField()}
            />
            <Button variant="outline" size="sm" onClick={addCustomField}>
              <Plus size={13} className="mr-1" /> 加字段
            </Button>
          </div>
        </div>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onCancel}>取消</Button>
        <Button variant="primary" size="sm" onClick={handleSave}>保存</Button>
      </div>
    </div>
  )
}

function FieldRow(props: {
  label: string
  type: 'text' | 'textarea' | 'kvmap'
  value: unknown
  placeholder?: string
  keyHint?: string
  valueHint?: string
  onChange: (v: unknown) => void
}) {
  return (
    <div>
      <label className="mb-1 block text-xs text-muted-foreground">{props.label}</label>
      {props.type === 'text' && (
        <Input value={asText(props.value)} placeholder={props.placeholder}
               onChange={(e) => props.onChange(e.target.value)} />
      )}
      {props.type === 'textarea' && (
        <textarea
          value={asText(props.value)}
          placeholder={props.placeholder}
          onChange={(e) => props.onChange(e.target.value)}
          className="h-16 w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm"
        />
      )}
      {props.type === 'kvmap' && (
        <KVMapEditor
          value={asRecord(props.value)}
          keyHint={props.keyHint}
          valueHint={props.valueHint}
          onChange={props.onChange}
        />
      )}
    </div>
  )
}

function KVMapEditor({ value, onChange, keyHint, valueHint }: {
  value: Record<string, string>
  onChange: (v: Record<string, string>) => void
  keyHint?: string
  valueHint?: string
}) {
  const [rows, setRows] = useState<[string, string][]>(Object.entries(value))

  const emit = (next: [string, string][]) => {
    setRows(next)
    onChange(Object.fromEntries(next.filter(([k]) => k.trim())))
  }

  return (
    <div className="space-y-1.5">
      {rows.map(([k, v], i) => (
        <div key={i} className="flex items-center gap-1.5">
          <Input value={k} placeholder={keyHint || '键'} className="w-2/5"
                 onChange={(e) => emit(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} />
          <Input value={v} placeholder={valueHint || '值'} className="flex-1"
                 onChange={(e) => emit(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} />
          <button onClick={() => emit(rows.filter((_, j) => j !== i))} className="shrink-0 opacity-50 hover:opacity-100">
            <Trash2 size={13} className="text-destructive" />
          </button>
        </div>
      ))}
      <button onClick={() => emit([...rows, ['', '']])}
              className="flex items-center gap-1 rounded border border-border px-2 py-1 text-xs hover:bg-accent">
        <Plus size={12} /> 加一行
      </button>
    </div>
  )
}
