// h_state 扩展字段的 owner 声明（module augmentation）。
import type {} from '../h-core/types'

declare module '../h-core/types' {
  interface H_STATE {
    /** 调教助手（owner: confinement-system） */
    sex_assist?: boolean
  }
}
