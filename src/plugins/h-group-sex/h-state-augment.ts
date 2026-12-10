// h_state 扩展字段的 owner 声明（module augmentation）。
// h-core 只拥有基础 H_STATE；本插件自己的字段由本文件声明，不从 h-core 借类型。
import type {} from '../h-core/types'

declare module '../h-core/types' {
  interface H_STATE {
    /** 群交模板（owner: h-group-sex） */
    group_sex_body_template?: Record<string, any>
  }
}
