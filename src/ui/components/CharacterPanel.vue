<script setup lang="ts">
import { ref, computed } from 'vue'
import { useGameStore } from '../stores/game-store'
import { useUIStore } from '../stores/ui-store'
import { getCurrentMod } from '../../core/mod-state'
import { apiSystem } from '../../core/api'
import type { AbilityApi } from '../../plugins/ability-progression/api-types'

const abilities = apiSystem.bindSync<AbilityApi>('abilities')
import CollapsibleSection from './CollapsibleSection.vue'

const props = withDefaults(defineProps<{
  target: 'player' | 'npc'
  characterId?: string
}>(), {
  characterId: undefined,
})

const gameStore = useGameStore()
const uiStore = useUIStore()

// 能力定义经插件 API 读取（UI 不直接 import 插件内部模块）；插件未加载 → 空表。
function abilityDefs(): Record<string, any> {
  try {
    return abilities.getDefinitions() ?? {}
  } catch {
    return {}
  }
}

const character = computed(() => {
  if (props.target === 'player') return gameStore.player
  if (props.characterId) return gameStore.charactersAtLocation.find(c => c.id === props.characterId) ?? null
  if (uiStore.selectedCharacterId) return gameStore.charactersAtLocation.find(c => c.id === uiStore.selectedCharacterId) ?? null
  return null
})

const tabs = ['属性', '特质']
const activeTab = ref('属性')

// 装备
const equipmentList = computed(() => {
  const char = character.value
  if (!char?.equipment || !gameStore.equipmentSlots) return []
  const equip = char.equipment as Record<string, string>
  return gameStore.equipmentSlots.filter(s => s.id in equip).map(s => ({ slotName: s.name, itemName: equip[s.id] }))
})

// 核心属性（base 命名空间中除性别外的所有数值属性）
const coreAttrs = computed(() => {
  const char = character.value
  if (!char?.base) return []
  const skip = ['性别']
  return Object.entries(char.base as Record<string, number>)
    .filter(([k]) => !skip.includes(k))
    .map(([k, v]) => ({ label: k, value: v }))
})

// 从 abilities.toml 按标签读取分组
function groupedByTag(tag: string) {
  return computed(() => {
    const char = character.value
    if (!char?.abilities) return []
    const defs = abilityDefs()
    const result: { label: string; level: number }[] = []
    for (const [name, val] of Object.entries(char.abilities as Record<string, any>)) {
      const def = defs[name]
      if (!def?.tags?.includes(tag)) continue
      if (def.display === false) continue // 2026-08-11：display=false 的能力不在面板显示
      const level = typeof val === 'number' ? val : (val?.level ?? 0)
      result.push({ label: name, level })
    }
    return result
  })
}

const senseAttrs = groupedByTag('sensation')     // 感觉
const abilAttrs = groupedByTag('abl')             // 能力
const markAttrs = groupedByTag('h_mark')           // 刻印

// 性技术（从 abilities.toml 中读取带 technique tag 的能力）
// 其他技能（排除 ABL 和性技术后的剩余能力）
const techniqueNames = computed(() => {
  const defs = abilityDefs()
  const names = new Set<string>()
  for (const [name, def] of Object.entries(defs)) {
    if (Array.isArray(def.tags) && def.tags.includes('technique')) names.add(name)
  }
  return names
})

function filterAbilities(isTechnique: boolean) {
  return computed(() => {
    const char = character.value
    const mod = getCurrentMod()
    if (!char?.abilities || !mod) return []
    const ablNames = new Set(Object.entries(mod.attributes)
      .filter(([, d]) => d.category === 'ability').map(([n]) => n))
    const tech = techniqueNames.value
    const result: { label: string; level: number }[] = []
    for (const [name, val] of Object.entries(char.abilities as Record<string, any>)) {
      if (ablNames.has(name)) continue
      const def = abilityDefs()[name]
      if (def?.display === false) continue // 2026-08-11：display=false 不在面板显示
      const isTech = tech.has(name)
      if (isTech !== isTechnique) continue
      const level = typeof val === 'number' ? val : (val?.level ?? 0)
      if (level === 0) continue // 未拥有（0 级）不显示——按需展开后未拥有无条目，此处兜底
      result.push({ label: name, level })
    }
    return result
  })
}

const techniqueAttrs = filterAbilities(true)
const skillAttrs = filterAbilities(false)

// 注释：秘籍-技能系统（2026-09-23）——常驻一栏下的四个**被动类别**分组。
// 类别读 `def.passive_kind`（不是 tag）：主动技能的系别是 `category`，两者刻意分开，
// 所以「异术」在主动/被动两侧同名也不会混（见 AGENTS「能力标签词表」）。
const PASSIVE_KINDS = ['内功', '护体', '轻功', '异术'] as const

/** 某被动类别下"已拥有（level>0）"的能力（普通函数——外层 computed 负责响应式收集） */
function listPassivesByKind(kind: string): { label: string; level: number }[] {
  void refreshTick.value
  const char = character.value as any
  if (!char?.abilities) return []
  const out: { label: string; level: number }[] = []
  for (const [name, val] of Object.entries(char.abilities as Record<string, any>)) {
    const def = abilityDefs()[name]
    if (!def || def.type !== 'passive' || def.passive_kind !== kind) continue
    if (def.display === false) continue
    const level = typeof val === 'number' ? val : (val?.level ?? 0)
    if (level <= 0) continue // 未拥有不显示
    out.push({ label: name, level })
  }
  return out
}

const passiveSections = computed(() =>
  PASSIVE_KINDS.map(kind => ({ kind, items: listPassivesByKind(kind) })),
)

/** 实体是普通对象（Pinia 不追踪内部字段）——装配/秘籍变动后手动 bump，让 computed 重算 */
const refreshTick = ref(0)

function isEquippable(abilityId: string): boolean {
  const def = abilityDefs()[abilityId] as any
  return Array.isArray(def?.equipped_mods) && def.equipped_mods.length > 0
}

const currentInternal = computed<string[]>(() => {
  void refreshTick.value
  const ch = character.value as any
  return Array.isArray(ch?.equipped_abilities) ? [...ch.equipped_abilities] : []
})

const internalSlots = computed(() => {
  void refreshTick.value
  const id = character.value?.id
  if (!id) return { used: 0, total: 1, unlimited: false }
  try {
    return apiSystem.callSync('internal', 'slots', id) as any
  } catch {
    return { used: currentInternal.value.length, total: 1, unlimited: false }
  }
})

const manualProgress = computed(() => {
  void refreshTick.value
  const ch = character.value as any
  const mod = getCurrentMod()
  const out: { label: string; level: number; cap: number }[] = []
  for (const [manualId, entry] of Object.entries(ch?.manuals ?? {}) as [string, any][]) {
    const def = (mod as any)?.manuals?.[manualId]
    const maxLayer = typeof def?.max_layer === 'number' ? def.max_layer : 10
    // 可练上限：持有载体（cap 缺省 = max_layer）与永久解锁取最大
    let cap = 0
    for (const item of (ch?.inventory ?? []) as any[]) {
      const acc = (mod as any)?.items?.[item?.itemId]?.manual_access
      if (acc?.manual !== manualId) continue
      cap = Math.max(cap, typeof acc.cap === 'number' ? acc.cap : maxLayer)
    }
    const unlocked = entry?.cap_unlocked
    if (typeof unlocked === 'number') cap = Math.max(cap, unlocked)
    cap = Math.min(cap, maxLayer)
    out.push({ label: def?.name ?? manualId, level: entry?.level ?? 0, cap })
  }
  return out
})

function toggleInternal(abilityId: string, equip: boolean): void {
  const id = character.value?.id
  if (!id) return
  try {
    apiSystem.callSync('internal', equip ? 'equip' : 'unequip', id, abilityId)
  } catch {
    // 插件未启用（面板静默降级）
  }
  refreshTick.value++
}

// 注释：同行中标记（follow-system 运行时写 sp_flag.is_follow）
const isFollowing = computed(() => {
  const ch = character.value as any
  return (ch?.sp_flag?.is_follow ?? 0) !== 0
})

// 注释：时停标记（复刻攻略-09 §6——时停中全场角色标签变「时停」；
// unconscious_h==3 = 时停冻结，h-time-stop 全图覆写，读实体字段直判）
const isTimeStopped = computed(() => {
  const ch = character.value as any
  return (ch?.sp_flag?.unconscious_h ?? 0) === 3
})
</script>

<template>
  <div class="character-panel">
    <h3 class="panel-character-name">
      {{ character?.name ?? '未知角色' }}
      <span v-if="isTimeStopped" class="timestop-tag">时停</span>
      <span v-if="isFollowing" class="follow-tag">同行中</span>
    </h3>
    <div class="tab-bar">
      <button v-for="tab in tabs" :key="tab" class="tab-button"
        :class="{ active: activeTab === tab }" @click="activeTab = tab">{{ tab }}</button>
    </div>
    <div class="tab-content">
      <!-- ═══ 属性页签 ═══ -->
      <div v-if="activeTab === '属性'">
        <CollapsibleSection title="装备" fold-key="panel-equip">
          <div v-if="equipmentList.length > 0" class="attr-list">
            <div v-for="item in equipmentList" :key="item.slotName" class="attr-row">
              <span class="attr-label">{{ item.slotName }}</span>
              <span class="attr-val">{{ item.itemName }}</span>
            </div>
          </div>
          <p v-else class="text-dim">（无装备）</p>
        </CollapsibleSection>

        <CollapsibleSection title="核心属性" fold-key="panel-core">
          <div class="attr-list">
            <div v-for="a in coreAttrs" :key="a.label" class="attr-row">
              <span class="attr-label">{{ a.label }}</span>
              <span class="attr-val">{{ a.value }}</span>
            </div>
          </div>
        </CollapsibleSection>

        <CollapsibleSection title="感觉" fold-key="panel-sense">
          <div v-if="senseAttrs.length > 0" class="attr-list">
            <div v-for="a in senseAttrs" :key="a.label" class="attr-row">
              <span class="attr-label">{{ a.label }}</span>
              <span class="attr-val">
                Lv{{ a.level }}
              </span>
            </div>
          </div>
          <p v-else class="text-dim">（无数据）</p>
        </CollapsibleSection>

        <CollapsibleSection title="能力" fold-key="panel-abil">
          <div v-if="abilAttrs.length > 0" class="attr-list">
            <div v-for="a in abilAttrs" :key="a.label" class="attr-row">
              <span class="attr-label">{{ a.label }}</span>
              <span class="attr-val">
                Lv{{ a.level }}
              </span>
            </div>
          </div>
          <p v-else class="text-dim">（无数据）</p>
        </CollapsibleSection>

        <CollapsibleSection title="刻印" fold-key="panel-mark">
          <div v-if="markAttrs.length > 0" class="attr-list">
            <div v-for="a in markAttrs" :key="a.label" class="attr-row">
              <span class="attr-label">{{ a.label }}</span>
              <span class="attr-val">{{ a.level }}</span>
            </div>
          </div>
          <p v-else class="text-dim">（无刻印）</p>
        </CollapsibleSection>

        <CollapsibleSection title="性技术" fold-key="panel-tech">
          <div v-if="techniqueAttrs.length > 0" class="attr-list">
            <div v-for="a in techniqueAttrs" :key="a.label" class="attr-row">
              <span class="attr-label">{{ a.label }}</span>
              <span class="attr-val">Lv{{ a.level }}</span>
            </div>
          </div>
          <p v-else class="text-dim">（无性技术）</p>
        </CollapsibleSection>

        <!-- 注释：常驻一栏的四个被动类别（manual-system/战斗规则集）——层数随秘籍；
             可装配的（写了 equipped_mods，通常是内功）显示装配/卸下按钮；内功位只在「内功」栏显示 -->
        <CollapsibleSection
          v-for="sec in passiveSections"
          :key="sec.kind"
          :title="`已修炼${sec.kind}`"
          :fold-key="`panel-passive-${sec.kind}`"
        >
          <div v-if="sec.kind === '内功'" class="attr-subhead">
            内功位 {{ internalSlots.unlimited ? '无限' : `${internalSlots.used}/${internalSlots.total}` }}
          </div>
          <div v-if="sec.items.length > 0" class="attr-list">
            <div v-for="a in sec.items" :key="a.label" class="attr-row">
              <span class="attr-label">{{ a.label }}</span>
              <span class="attr-val">
                Lv{{ a.level }}
                <template v-if="isEquippable(a.label)">
                  <button
                    v-if="currentInternal.includes(a.label)"
                    class="attr-action"
                    @click="toggleInternal(a.label, false)"
                  >卸下</button>
                  <button v-else class="attr-action" @click="toggleInternal(a.label, true)">装配</button>
                </template>
              </span>
            </div>
          </div>
          <p v-else class="text-dim">（未修炼{{ sec.kind }}）</p>
        </CollapsibleSection>

        <!-- 注释：秘籍进度（修炼在「秘籍修炼」面板；这里只读展示层数与可练上限） -->
        <CollapsibleSection title="秘籍" fold-key="panel-manual">
          <div v-if="manualProgress.length > 0" class="attr-list">
            <div v-for="m in manualProgress" :key="m.label" class="attr-row">
              <span class="attr-label">{{ m.label }}</span>
              <span class="attr-val">{{ m.level }} / {{ m.cap }} 层</span>
            </div>
          </div>
          <p v-else class="text-dim">（未修炼秘籍）</p>
        </CollapsibleSection>

        <CollapsibleSection title="其他技能" fold-key="panel-skill">
          <div v-if="skillAttrs.length > 0" class="attr-list">
            <div v-for="a in skillAttrs" :key="a.label" class="attr-row">
              <span class="attr-label">{{ a.label }}</span>
              <span class="attr-val">Lv{{ a.level }}</span>
            </div>
          </div>
          <p v-else class="text-dim">（无技能）</p>
        </CollapsibleSection>
      </div>

      <!-- ═══ 特质页签 ═══ -->
      <div v-else-if="activeTab === '特质'">
        <p class="text-dim">特质内容（TODO）</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.character-panel { display: flex; flex-direction: column; gap: var(--gap-small); }
.panel-character-name { font-family: var(--font-title); color: var(--color-primary); text-align: center; }
.timestop-tag,
.follow-tag {
  margin-left: 6px;
  padding: 0 6px;
  border-radius: var(--radius-button);
  color: var(--color-surface);
  font-size: 0.7rem;
  vertical-align: middle;
}
.timestop-tag { background-color: var(--color-secondary); }
.follow-tag { background-color: var(--color-success); }
.tab-bar { display: flex; gap: 2px; flex-wrap: wrap; border-bottom: 1px solid var(--color-border); }
.tab-button { padding: var(--gap-small); background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-button) var(--radius-button) 0 0; color: var(--color-text); cursor: pointer; font-size: 0.75rem; min-height: 44px; }
.tab-button.active { background: var(--color-primary); color: var(--color-surface); }
.tab-content { padding: var(--gap-small); }
.attr-list { display: flex; flex-direction: column; gap: 2px; }
.attr-row { display: flex; justify-content: space-between; font-size: 0.875rem; padding: 2px 0; }
.attr-label { color: var(--color-text-secondary); }
.attr-val { color: var(--color-text); font-weight: bold; }
.attr-level { color: var(--color-primary); font-size: 0.75rem; margin-left: 4px; }
.attr-subhead { color: var(--color-text-secondary); font-size: 0.8rem; margin-bottom: 2px; }
.attr-action {
  margin-left: var(--gap-small);
  padding: 0 var(--gap-small);
  min-height: 24px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-button);
  color: var(--color-text);
  cursor: pointer;
  font-size: 0.75rem;
}
.text-dim { color: var(--color-text-secondary); font-size: 0.875rem; }
</style>
