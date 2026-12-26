// core 可变状态的统一登记（2026-12-10，ADR-0033）。
// 每个 owner 在这里声明自己的 reset 与适用域；boot/测试通过 runtime-registry 调用，
// 不再各自记住“该清哪几样”。
import { apiSystem } from './api'
import { __resetAttributeEval } from './attribute-eval'
import { clearCharacterValidators } from './character-contract'
import { clearAllCommandHooks, clearBehaviorHistory } from './command-executor'
import { commandRegistry } from './command-registry'
import { conditionEngine } from './condition-engine'
import { conditionRegistry } from './condition-registry'
import { clearContextProviders } from './context-registry'
import { clearDefinitionData } from './definition-registry'
import { effectTypeRegistry } from './effect-type-registry'
import { entitySystem } from './entity-system'
import { errorReporter } from './error-reporter'
import { eventBus } from './event-bus'
import { gameContext } from './game-context'
import { setCurrentMod } from './mod-state'
import { narrativeLog } from './narrative-log'
import { randomEventEngine } from './random-event'
import { clearBodySettleFreezeRules } from './realtime-settle'
import { clearGameStateProviders, clearRestoreHooks } from './save-system'
import { clearWorldResetHooks } from './world-hooks'
import { clearSkipRules } from './skip-registry'
import { resetPendingSpawns } from './spawn-system'
import { useRegistry } from './use-registry'
import { registerResettable } from './runtime-registry'

/**
 * 登记 core 的全部可变状态（幂等）。
 * boot 域 = bootEngine 原有的 4 项（保持行为不变）；
 * test 域 = 完整隔离（供“同进程二次启动”测试使用）。
 */
export function registerCoreResettables(): void {
  // ── boot：启动前可安全清 ──
  registerResettable({ id: 'entity-system', scopes: ['boot', 'test', 'mod-switch'], reset: () => entitySystem.clear() })
  registerResettable({ id: 'command-registry', scopes: ['boot', 'test'], reset: () => commandRegistry.clear() })
  registerResettable({ id: 'error-reporter', scopes: ['boot', 'test'], reset: () => errorReporter.clear() })
  registerResettable({ id: 'condition-engine', scopes: ['boot', 'test'], reset: () => conditionEngine.clear() })

  // ── test：完整隔离（插件会在下一次 boot 重新注册）──
  registerResettable({ id: 'condition-registry', scopes: ['test', 'mod-switch'], reset: () => conditionRegistry.clear() })
  registerResettable({ id: 'context-providers', scopes: ['test', 'mod-switch'], reset: clearContextProviders })
  registerResettable({ id: 'api-system', scopes: ['test'], reset: () => apiSystem.clear() })
  registerResettable({ id: 'event-bus', scopes: ['test'], reset: () => eventBus.clear() })
  registerResettable({ id: 'definition-data', scopes: ['test', 'mod-switch'], reset: () => clearDefinitionData() })
  registerResettable({ id: 'effect-types', scopes: ['test'], reset: () => effectTypeRegistry.clear() })
  registerResettable({ id: 'use-registry', scopes: ['test'], reset: () => useRegistry.clear() })
  registerResettable({ id: 'skip-rules', scopes: ['test'], reset: () => clearSkipRules() })
  registerResettable({ id: 'character-validators', scopes: ['test'], reset: () => clearCharacterValidators() })
  registerResettable({ id: 'command-hooks', scopes: ['test'], reset: () => clearAllCommandHooks() })
  registerResettable({ id: 'behavior-history', scopes: ['test'], reset: () => clearBehaviorHistory() })
  registerResettable({ id: 'body-settle-rules', scopes: ['test', 'mod-switch'], reset: () => clearBodySettleFreezeRules() })
  registerResettable({ id: 'save-providers', scopes: ['test', 'mod-switch'], reset: () => clearGameStateProviders() })
  registerResettable({ id: 'save-restore-hooks', scopes: ['test', 'mod-switch'], reset: () => clearRestoreHooks() })
  registerResettable({ id: 'world-reset-hooks', scopes: ['test', 'mod-switch'], reset: () => clearWorldResetHooks() })
  registerResettable({ id: 'world-reset-hooks', scopes: ['test', 'mod-switch'], reset: () => clearWorldResetHooks() })
  registerResettable({ id: 'spawn-pending', scopes: ['test', 'mod-switch'], reset: () => resetPendingSpawns() })
  registerResettable({ id: 'random-event', scopes: ['test', 'mod-switch'], reset: () => randomEventEngine.clear() })
  registerResettable({ id: 'narrative-log', scopes: ['test'], reset: () => narrativeLog.clear() })
  registerResettable({ id: 'game-context', scopes: ['test'], reset: () => gameContext.reset() })
  registerResettable({ id: 'game-context-location-resolver', scopes: ['test'], reset: () => gameContext.clearLocationResolver() })
  registerResettable({ id: 'mod-state', scopes: ['test', 'mod-switch'], reset: () => setCurrentMod(null) })
  registerResettable({ id: 'attribute-eval', scopes: ['test'], reset: () => __resetAttributeEval() })
}
