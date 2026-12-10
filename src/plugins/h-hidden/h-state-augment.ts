// h_state 扩展字段的 owner 声明（module augmentation）。
import type {} from '../h-core/types'

declare module '../h-core/types' {
  interface H_STATE {
    /** 隐奸被发现程度 0-100（owner: h-hidden） */
    hidden_sex_discovery_dregree?: number
  }
}
