// 身体特征各模块共用的"去重告警"工厂。
//
// 为什么是工厂而不是全局单例：每个模块（身高/体重/胸围…）原先各有一个 `warned` Set，
// 测试也在各自的 beforeEach 里清各自的集合。共享一个全局 Set 会把模块间隔离变成隐式耦合；
// 工厂让每个模块保留自己的去重域，只把重复的 15 行实现收敛到一处。
import { errorReporter } from '../../core/error-reporter'

export interface WarnOnce {
  /** 同一角色 + 同一告警文本只报一次。 */
  warnOnce: (char: any, msg: string) => void
  /** 清空本模块的去重记录（测试隔离 / resetDims 用）。 */
  clear: () => void
}

/** @param label 模块主题，拼进消息：`角色 '<id>' <label>：<msg>` */
export function createWarnOnce(label: string): WarnOnce {
  const warned = new Set<string>()
  return {
    warnOnce(char: any, msg: string): void {
      const key = `${char?.id}:${msg}`
      if (warned.has(key)) return
      warned.add(key)
      errorReporter.report({
        source: 'body-shape-system',
        severity: 'warning',
        message: `角色 '${char?.id}' ${label}：${msg}`,
      })
    },
    clear(): void {
      warned.clear()
    },
  }
}
