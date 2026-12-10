// 世界显示配置：theme / calendar。
import type { CalendarConfig, LoadedMod, RawTomlMap } from '../mod-types'
import { parseFile } from './shared'

export function loadWorldConfig(rawTomlMap: RawTomlMap, mod: LoadedMod, modName: string): void {
  // 注释：移动配置（move.toml）由 map-system 拥有（definition-registry）

  const themePath = `/mods/${modName}/theme.toml`
  if (themePath in rawTomlMap) {
    mod.theme = parseFile(themePath, rawTomlMap[themePath]) as Record<
      string,
      Record<string, string>
    >
  }

  // 注释：装备槽位（equipment.toml）由 inventory-system 拥有（definition-registry）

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
