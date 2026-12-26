// 注释：当前内功选择（阴阳适性取值用）——玩家按 equipped_abilities 装配；NPC 自动选最优
//  · 玩家：char.equipped_abilities（manual-system 维护）里第一个「已学会（level>0）的内功」；
//          没装配 = 无内功（阴阳倍率 1.0），不自动兜底（是否装配由玩家决定）
//  · NPC：char.abilities 里所有已学会内功，按 品级高 → 适性高（max(阴, 阳)）→ 代码顺序先 选一本
//          没有内功 = 无内功（倍率 1.0）
//  · 「内功」判定：type === 'passive' && passive_kind === '内功'
//  · 品级字符串取 def.grade，缺省回退 def.xp_tier；未知品级按最低处理
import { isPlayerChar } from '../../../../src/core/game-context'

export const INTERNAL_GRADE_ORDER: Record<string, number> = {
  不入流: 0,
  三流: 1,
  二流: 2,
  一流: 3,
  超一流: 4,
  顶级: 5,
  绝世: 6,
}

export interface SelectedInternalArt {
  id: string
  def: Record<string, any>
}

const num = (v: any): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** 内功适性峰值：max(阴, 阳)（比较用，不是绝对值；负值照常参与比较） */
export function internalAffinityMax(def: Record<string, any> | undefined): number {
  if (!def) return 0
  return Math.max(num(def.yin_affinity), num(def.yang_affinity))
}

/** 品级数值（越高越强；未知/缺省按 -1，低于不入流） */
export function internalGradeRank(def: Record<string, any> | undefined): number {
  if (!def) return -1
  const grade = String(def.grade ?? def.xp_tier ?? '').trim()
  return INTERNAL_GRADE_ORDER[grade] ?? -1
}

function isInternalArtDef(def: Record<string, any> | undefined): boolean {
  return !!def && def.type === 'passive' && def.passive_kind === '内功'
}

function learnedLevel(char: any, id: string): number {
  const entry = char?.abilities?.[id]
  return typeof entry?.level === 'number' ? entry.level : 0
}

/**
 * 当前内功：玩家读 equipped_abilities；NPC 按品级/适性 max(阴阳)/代码顺序自动选。
 * @param char 角色实体（读 abilities / equipped_abilities）
 * @param defs 当前 mod 的能力定义（getAbilities()）
 * @param player 是否玩家角色；缺省按 gameContext 的 player.id 判定
 */
export function selectCurrentInternalArt(
  char: any,
  defs: Record<string, any>,
  player: boolean = isPlayerChar(char?.id),
): SelectedInternalArt | null {
  if (!char || !defs) return null

  if (player) {
    const equipped = Array.isArray(char.equipped_abilities) ? char.equipped_abilities : []
    for (const id of equipped) {
      if (typeof id !== 'string') continue
      const def = defs[id]
      if (!isInternalArtDef(def)) continue
      if (learnedLevel(char, id) <= 0) continue
      return { id, def }
    }
    return null
  }

  let best: SelectedInternalArt | null = null
  let bestGrade = -Infinity
  let bestAffinity = -Infinity
  // Object.entries 顺序 = 角色 abilities 对象代码顺序；并列时保留先出现者
  for (const id of Object.keys(char.abilities ?? {})) {
    const def = defs[id]
    if (!isInternalArtDef(def)) continue
    if (learnedLevel(char, id) <= 0) continue
    const grade = internalGradeRank(def)
    const affinity = internalAffinityMax(def)
    if (!best || grade > bestGrade || (grade === bestGrade && affinity > bestAffinity)) {
      best = { id, def }
      bestGrade = grade
      bestAffinity = affinity
    }
  }
  return best
}

/** 读招式定义上的阴阳适性（缺省 0） */
export function skillAffinities(skill: any): { skillYin: number; skillYang: number } {
  return {
    skillYin: num(skill?.yin_affinity),
    skillYang: num(skill?.yang_affinity),
  }
}

/** 读内功定义上的阴阳适性（缺省 0） */
export function internalAffinities(internal: SelectedInternalArt | null): { internalYin: number; internalYang: number } {
  return {
    internalYin: num(internal?.def?.yin_affinity),
    internalYang: num(internal?.def?.yang_affinity),
  }
}
