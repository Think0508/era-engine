// 运行时数据桶：migrations / random events。指令与 effect_blocks 由 h-core 拥有
// （src/plugins/h-core/instruction-load.ts，definition-registry）。
import { errorReporter } from '../error-reporter'
import type {
  LoadedMod, RawTomlMap,
  MigrationStep, RandomEventDef,
} from '../mod-types'
import { parseFile } from './shared'

export function loadRuntimeData(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {

  // 注释：加载存档迁移 steps（audit-f 修复，2026-08-12）——mods/[mod]/migrations/*.toml
  // 的 [[migrations]] 条目平铺合并（按文件遍历顺序）；读档时 migrateSaveData 执行
  // （此前迁移零生产调用 = 静默从未生效）
  const migrations: MigrationStep[] = []
  for (const [path, raw] of Object.entries(rawTomlMap)) {
    if (!path.startsWith(`/mods/${modName}/`)) continue
    if (!path.includes('/migrations/') || !path.endsWith('.toml')) continue
    const data = parseFile(path, raw)
    const steps = (data.migrations as MigrationStep[] | undefined) ?? []
    for (const step of steps) {
      if (step && (step.rename || step.default || step.transform)) {
        migrations.push(step)
      }
    }
  }
  mod.migrations = migrations

  // 注释：ai-behaviors/ai-work/ai-entertainment 由 npc-ai-system 拥有（definition-registry）

  // 注释：加载随机事件（random-event-system 消费）——累积式追加（插件默认层 +
  // mod 定义全部并入，同 ai-targets 注册表语义；文件按行为分：definitions/events/*.toml）
  const events: RandomEventDef[] = []
  for (const path of Object.keys(rawTomlMap)) {
    const isEventsFile = path.endsWith('/events.toml') || path.includes('/events/')
    if (!isEventsFile || !path.endsWith('.toml')) continue
    const data = parseFile(path, rawTomlMap[path])
    const list = (data.events as RandomEventDef[]) ?? []
    for (const ev of list) {
      if (!ev?.id) {
        errorReporter.report({ source: 'mod-loader', severity: 'error', file: path, message: 'events 文件条目缺 id 字段，跳过' })
        continue
      }
      if (!ev?.behavior) {
        errorReporter.report({ source: 'mod-loader', severity: 'error', file: path, message: `事件 '${ev.id}' 缺 behavior 字段，跳过` })
        continue
      }
      if (events.some(existing => existing.id === ev.id)) {
        errorReporter.report({ source: 'mod-loader', severity: 'warning', file: path, message: `事件 id '${ev.id}' 重复，后者覆盖` })
        events.splice(events.findIndex(e => e.id === ev.id), 1)
      }
      events.push(ev)
    }
  }
  mod.events = events
}
