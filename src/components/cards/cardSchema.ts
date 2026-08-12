import type { StoryCardType } from '@/types'

export type CardFieldType = 'text' | 'textarea' | 'kvmap'

export interface CardFieldSchema {
  key: string
  label: string
  type: CardFieldType
  placeholder?: string
  keyHint?: string
  valueHint?: string
}

export const CARD_SCHEMAS: Record<StoryCardType, CardFieldSchema[]> = {
  character: [
    { key: '外貌', label: '外貌', type: 'textarea', placeholder: '五官、体型、标志性特征…' },
    { key: '衣着', label: '衣着', type: 'textarea' },
    { key: '性格', label: '性格', type: 'textarea' },
    { key: '能力', label: '能力', type: 'textarea' },
    { key: '关系', label: '关系', type: 'kvmap', keyHint: '角色名', valueHint: '关系（如：师徒）' },
    { key: '当前状态', label: '当前状态', type: 'kvmap', keyHint: '状态项（如：伤势/位置）', valueHint: '值' },
    { key: '备注', label: '备注', type: 'textarea' },
  ],
  scene: [
    { key: '描述', label: '描述', type: 'textarea' },
    { key: '氛围', label: '氛围', type: 'textarea' },
    { key: '所属地区', label: '所属地区', type: 'text' },
    { key: '备注', label: '备注', type: 'textarea' },
  ],
  setting: [
    { key: '设定内容', label: '设定内容', type: 'textarea' },
    { key: '来源', label: '来源', type: 'text' },
    { key: '备注', label: '备注', type: 'textarea' },
  ],
  timeline: [
    { key: '时间', label: '时间', type: 'text' },
    { key: '事件', label: '事件', type: 'textarea' },
    { key: '涉及角色', label: '涉及角色', type: 'text', placeholder: '逗号分隔' },
    { key: '备注', label: '备注', type: 'textarea' },
  ],
  item: [
    { key: '描述', label: '描述', type: 'textarea' },
    { key: '功能', label: '功能', type: 'textarea' },
    { key: '持有者', label: '持有者', type: 'text' },
    { key: '备注', label: '备注', type: 'textarea' },
  ],
}
