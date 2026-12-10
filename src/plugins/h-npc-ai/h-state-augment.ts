// h_state 扩展字段的 owner 声明（module augmentation）。
import type {} from '../h-core/types'

declare module '../h-core/types' {
  interface H_STATE {
    /** 装睡中（owner: h-npc-ai；sleep-system 只经 h-core helper 写入） */
    pretend_sleep?: boolean
    /** NPC 逆推激活（owner: h-npc-ai） */
    npc_active_h?: boolean
  }
}
