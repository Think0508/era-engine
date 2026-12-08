// 世界显示配置：move / theme / equipment / calendar。
import type { MoveConfig } from '../types'
import type { CalendarConfig, EquipmentSlot, LoadedMod, RawTomlMap } from '../mod-types'
import { createLoadMerged, parseFile } from './shared'

export function loadWorldConfig(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  const loadMerged = createLoadMerged(rawTomlMap, modName)

  // 注释：加载移动配置（插件默认 + mod override）
  // loadMerged 返回 [move] 段本身（已按 key 解包）；部分字段缺失时必须保留内置默认，
  // 否则 child_time_cost / edge_default_time_cost 会变 undefined（时间代价 NaN）
  const moveData = loadMerged<Partial<MoveConfig>>('move.toml', 'move')
  if (moveData) mod.moveConfig = { ...mod.moveConfig, ...moveData }

  const themePath = `/mods/${modName}/theme.toml`
  if (themePath in rawTomlMap) {
    mod.theme = parseFile(themePath, rawTomlMap[themePath]) as Record<
      string,
      Record<string, string>
    >
  }

  // 注释：equipment.toml 和 calendar.toml 是 mod 文化/显示层定义
  const equipmentData = loadMerged<{ slots: EquipmentSlot[] }>('equipment.toml', 'slots', true)
  if (equipmentData?.slots) mod.equipmentSlots = equipmentData.slots

  const calendarPath = `/mods/${modName}/definitions/calendar.toml`
  if (calendarPath in rawTomlMap) {
    const data = parseFile(calendarPath, rawTomlMap[calendarPath])
    const cal = data.calendar as CalendarConfig | undefined
    if (cal) {
      mod.calendar = {
        month_names: cal.month_names ?? [],
        weekday_names: cal.weekday_names ?? [],
        hour_names: cal.hour_names,
      }
    }
  }
}
