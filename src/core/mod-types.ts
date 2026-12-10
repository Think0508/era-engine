// 模组数据 schema 类型定义（2026-08-15 E1 拆分——mod-loader 类型段独立）
import type { Edge, EntityData, LocationData, MapLayout, MigrationStep } from './types'
import type { Effect } from './effect-type-registry'
import type { StyledTalkDisplay } from './talk-display'
// 转导出（mod-parse/mod-validate/外部消费者统一从本文件或 mod-loader 导入）
export type { Edge, EntityData, LocationData, MapLayout, MigrationStep } from './types'
export type { Effect } from './effect-type-registry'

export interface ModDependency {
  plugin: string
  version: string
}

export interface AttributeDefinition {
  type: string
  default: unknown
  category: string
  compute?: string
  display?: boolean
  display_group?: string
  daily_reset?: boolean
  level_thresholds?: number[]
  sex?: 'male' | 'female'
}

// 注释：装备槽位定义由 inventory-system 拥有（src/plugins/inventory-system/types.ts）。

// 注释：H 指令定义由 h-core 拥有（src/plugins/h-core/instruction-types.ts）。

export interface CalendarConfig {
  month_names: string[]
  weekday_names: string[]
  hour_names?: string[]
}

// 注释：NPC spawn 定义由 npc-ai-system 拥有（src/plugins/npc-ai-system/types.ts）。

// 注释：反应式口上条目（展示字段来自 core 唯一源 StyledTalkDisplay，2026-08-23 收敛）
export interface ReactiveLine extends StyledTalkDisplay {
  scene: string
  condition?: string
  text: string
  effects?: Effect[]
  // 注释：权重（T1 权重系统）——静态权重，等价 erArk CVP_Weight|0 固定权重；缺省时权重 =
  // 前提权重（high_N 累加 + 满足前提数），无条件 = 1
  weight?: number
  // 注释：口上版本（T4 版本化）——同一场景多版本时按角色 character_text_version 选择
  version?: number
}

// 注释：对话行 = 纯文本或带展示字段的叙事行（结构同 narrative-system 的 NarrativeLine；
// core 不依赖插件类型，用 StyledTalkDisplay 组合出等价结构）
export type ConversationLine = string | (StyledTalkDisplay & { speaker?: string; text: string })

// 注释：交互式对话
export interface ConversationNode {
  id: string
  lines: ConversationLine[]
  choices?: { text: string; next: string; condition?: string; effects?: any[] }[]
  effects?: any[]
  next?: string
}

export interface Conversation {
  id: string
  condition?: string
  nodes: ConversationNode[]
}

// 注释：天赋定义 schema 由 ability-progression 拥有（src/plugins/ability-progression/types.ts）。

// 注释：能力升级需求（erArk need_string 语义化：A能力等级/T素质存在/J宝珠/E经验/F好感/X信赖）
// ability_sum：聚合判定——sum(带 tag 的能力等级) ≥ 当前等级 × per_level（玩家）/ per_level_npc（NPC）
export interface UpgradeNeed {
  type: 'ability' | 'talent' | 'juel' | 'experience' | 'favorability' | 'trust' | 'ability_sum'
  id?: string | number   // ability/talent 用名称；juel/experience 用 erArk 数字 id（直通）
  value?: number         // 需求值（talent 类型 = 存在性检查，无 value）
  tag?: string           // ability_sum 用：按能力标签聚合
  kind?: string          // ability_sum 用：按被动类别（passive_kind：内功/护体/轻功/异术）聚合；与 tag 二选一
  per_level?: number     // ability_sum 用（玩家倍率）
  per_level_npc?: number // ability_sum 用（NPC 倍率）
}

// 注释：能力 / 天赋定义 schema 由 ability-progression 拥有（src/plugins/ability-progression/types.ts）。

// 注释：套装定义 schema 由 set-system 拥有（src/plugins/set-system/types.ts）。

// 注释：状态效果定义 schema 由 status-system 拥有（src/plugins/status-system/types.ts）。

// 注释：秘籍定义 schema 由 manual-system 拥有（src/plugins/manual-system/types.ts）。

// 注释：宝珠定义由 ability-progression 拥有（src/plugins/ability-progression/types.ts）。

// 注释：任务定义
export interface ConversationRef {
  type: 'character' | 'global' | 'quest' | 'event' | 'scene'
  character?: string    // type=character 时：角色 ID
  name?: string         // type=character/global 时：文件名（不含.toml）；type=scene 时：对话树 ID
  path?: string         // type=quest/event 时：相对路径
  scene?: string        // type=scene 时：任务 ID（sceneId，内嵌对话归属）
}

// 注释：解析 ConversationRef → Conversation 数据
// 字符串简写格式: "type:参数" → 自动转为 ConversationRef 对象
export function parseConversationRef(ref: string | ConversationRef): ConversationRef {
  if (typeof ref === 'string') {
    const colonIdx = ref.indexOf(':')
    if (colonIdx < 0) return { type: 'global', name: ref }
    const type = ref.slice(0, colonIdx) as ConversationRef['type']
    const rest = ref.slice(colonIdx + 1)

    if (type === 'character') {
      const slashIdx = rest.indexOf('/')
      if (slashIdx < 0) return { type: 'character', character: rest, name: '' }
      return { type: 'character', character: rest.slice(0, slashIdx), name: rest.slice(slashIdx + 1) }
    }
    if (type === 'global') return { type: 'global', name: rest }
    if (type === 'quest' || type === 'event') return { type, path: rest }
    if (type === 'scene') {
      // 格式 "scene:{sceneId}/{dialogueId}"
      const slashIdx = rest.indexOf('/')
      return { type: 'scene', scene: rest.slice(0, slashIdx), name: rest.slice(slashIdx + 1) }
    }
    return { type: 'global', name: ref }
  }
  return ref
}

// 注释：对话数据桶形状（数据 owner: dialogue-system 的 ConversationDefinitions）
export interface ConversationStore {
  character: Map<string, Map<string, Conversation>>
  global: Map<string, Conversation>
  quest: Map<string, Conversation>
  event: Map<string, Conversation>
  scene: Map<string, Map<string, Conversation>>
}

// 注释：根据 ConversationRef 查找 Conversation 数据
export function resolveConversation(
  conversations: ConversationStore,
  ref: ConversationRef,
): Conversation | undefined {
  switch (ref.type) {
    case 'character':
      if (!ref.character || !ref.name) return undefined
      return conversations.character.get(ref.character)?.get(ref.name)
    case 'global':
      return ref.name ? conversations.global.get(ref.name) : undefined
    case 'quest':
      return ref.path ? conversations.quest.get(ref.path) : undefined
    case 'event':
      return ref.path ? conversations.event.get(ref.path) : undefined
    case 'scene':
      // C5：任务内嵌对话——sceneId（任务 ID）→ dialogueId → Conversation
      return ref.scene ? conversations.scene.get(ref.scene)?.get(ref.name ?? '') : undefined
  }
}

// 注释：objective 目标定义（C4 扩展——事件驱动的脚本化目标）
// 既有类型（reach_location/kill_count/collect_items/talk_to）：target/item/count/character
// C4 custom 类型：event（监听的事件名）+ script（scripts/ 下 .js）+ params（脚本参数）
// + fail_event（失败事件，脚本返回 'pending' 时触发 on_fail 步骤；缺省 = 继续挂起）
export interface QuestObjective {
  type: string
  // C4：custom objective
  event?: string
  script?: string
  params?: Record<string, any>
  fail_event?: string
  on_fail?: string
  // 既有类型字段保持
  target?: string
  item?: string
  count?: number
  character?: string
}

export interface QuestStep {
  id: string
  type: string          // dialogue/combat/objective/reward/spawn/condition/goto/scene/script
  next?: string
  // dialogue
  conversation?: ConversationRef | string  // 对象或字符串简写 "type:参数"
  speaker?: string                          // 可选：默认说话者
  lines?: string[]
  // combat
  enemies?: string[]
  on_win?: string
  on_lose?: string
  // objective
  objective?: QuestObjective
  // reward
  effects?: any[]
  // condition
  condition?: string
  else?: string
  // goto
  target?: string
  // scene（嵌套子场景）
  scene_id?: string
  // spawn（2026-08-14 A-I-3 接线——template/at_location/count → 实例化角色）
  template?: string          // templates/character/ 下的模板 id
  at_location?: string       // 生成放置地点（缺省 = 当前地点）
  count?: number             // 生成数量（缺省 1）
  // C1：步骤执行上下文（quest-script C' 模型 Task 1）
  // 注意：target 为 goto 步骤的下一步 step id；在 reward 步骤里是执行目标角色
  // （'player' | 'selected' | 角色ID，默认 UI 选中）——按 step.type 区分语义
  source?: string             // 'player' | 'selected' | 角色ID，默认 'player'
  // C3：script 步骤（Task 3 使用，先定义字段）
  script?: string             // mod scripts/ 下的 .js 文件名
  params?: Record<string, any>
}

// 注释：C6——scene 触发声明（triggers 字段）
// type=command：指定指令执行时（condition 满足）改道启动本场景（指令自身行为不执行）
// type=dialogue_end：与指定角色对话结束时启动本场景
// location_enter/item_used/time：Phase 2 计划类型（本次未实现——数据里出现报 error，
// 防止作者以为已生效）
export type QuestTriggerType = 'command' | 'dialogue_end' | 'location_enter' | 'item_used' | 'time'

export interface QuestTrigger {
  type: QuestTriggerType
  command?: string    // type=command：指令 id
  character?: string  // type=dialogue_end：对话角色 id
  condition?: string  // 可选触发条件（条件引擎表达式，type=command 常用）
}

export interface Quest {
  id: string
  title?: string
  description?: string
  type: string          // main/side/event
  parent?: string       // 可选：父 scene ID，UI 显示层级用
  prerequisites?: string[]
  auto_start_condition?: string
  condition?: string    // 可选：自动触发条件（event 和 quest 通用）
  display?: string      // "current" 显示剧情面板 / "hidden" 全程隐藏 / "log" 只记大事志
  visible?: string      // 可选：条件——满足时 quest 在 UI 中可见
  vars?: Record<string, any>  // C2：场景变量初始值（任务间通信走数据）
  steps: QuestStep[]
  // C5：任务内嵌对话树（[[dialogues]] 段，与独立 conversation 文件同格式）——
  // 引用写法 conversation = "scene:{sceneId}/{dialogueId}" 或 {type="scene", scene, name}
  dialogues?: { id: string; nodes: ConversationNode[] }[]
  // C6：触发声明（command 拦截 / dialogue_end）——条件满足时自动启动本场景
  triggers?: QuestTrigger[]
}

// 注释：关系类型/端对/关系组定义由 character-system 拥有
// （src/plugins/character-system/relation-types.ts）。

// ── NPC AI 数据定义由 npc-ai-system 拥有（src/plugins/npc-ai-system/types.ts）──

// ── 随机事件定义（events.toml / events/*.toml [[events]]）——random-event-system 插件消费；
// core 仅作通用数据桶，不认识事件语义——behavior 挂载键是任意字符串（玩家指令 id /
// NPC 行为块 id / move / wait），语义与校验在插件层。erArk Character_Event.json 等价物
export interface RandomEventDef {
  /** 事件唯一 id（英文 kebab） */
  id: string
  /** 挂载键：玩家指令 id / NPC 行为块 id / move / wait（字符串，引擎不预设） */
  behavior: string
  /** 0|1 结算事件（合并语义）；2 = 静默事件 */
  type: number
  /** 空=通用；非空=角色专属（角色 id） */
  adv?: string
  /** 分桶（erArk sys_1/sys_0/any/both）：self=匹配触发者 adv；target=匹配交互对象 adv */
  side?: 'self' | 'target' | 'any' | 'both'
  /** "选项文本|正文"（父/子事件用分隔） */
  text?: string
  /** 前提 ID 列表（conditionEngine 权重通道，0 淘汰，返回值即权重） */
  premises?: string[]
  /** 现有条件表达式（布尔门） */
  condition?: string
  /** 触发记录守卫：seen/unseen × once/today */
  trigger_guard?: 'seen_once' | 'unseen_once' | 'seen_today' | 'unseen_today'
  /** 子事件标记（父子匹配：子前提 ⊇ 父前提） */
  option_son?: boolean
  /** 效果列表（effectTypeRegistry） */
  effects?: Effect[]
  comment?: string
}

export interface LoadedMod {
  id: string
  name: string
  version: string
  dependencies: ModDependency[]
  // 注释：meta.toml 可选字段（AGENTS §39）——起始地点/玩家实体，main.ts 启动用
  startingLocation?: string
  playerCharacter?: string
  // 注释：标题画面素材（2026-08-14 审查补——此前 TitleScreen 用 (mod as any).meta 取
  // title/description/title_image 恒 undefined，标题文字/描述/图片永不显示）
  title?: string
  description?: string
  titleImage?: string
  // 注释：加载画面素材（方案 B，2026-08-10）——mod 声明的 loading_video/loading_image
  // 路径相对 mod 根（如 "assets/loading.gif"）；未声明 → 引擎用 index.html 的闪烁文字 fallback
  loadingImage?: string
  loadingVideo?: string
  // 注释：升级结算开关（2026-08-11 成长系统，erArk base_setting[1]/[2] 语义，mod 级配置）——
  // 玩家睡眠 / NPC 睡眠 / NPC H结束 时是否执行能力升级+素质获得结算；缺省全开
  upgradeSettings: {
    player_sleep: boolean
    npc_sleep: boolean
    npc_h_end: boolean
  }
  // 注释：世界观文案（meta.toml [ui_text] 段）——引擎通用默认值由 core/ui-text.ts 提供，
  // mod 按 key 覆盖（如"存档"→"神经连接柜"）。core 不认具体世界观词
  uiTexts: Record<string, string>
  entities: Map<string, Map<string, EntityData>>
  locations: Map<string, LocationData>
  graph: Edge[]
  layouts: Map<string, MapLayout>
  bindings: Record<string, Record<string, string>>
  theme: Record<string, Record<string, string>>
  attributes: Record<string, AttributeDefinition>
  // 注释：装备槽位由 inventory-system 拥有（definition-registry）
  calendar: CalendarConfig | null
  // 注释：Phase 6-7
  // 注释：口上（scene/character/specific）与交互式对话树由 dialogue-system 拥有（definition-registry）
  // 注释：Phase 8-10 新增
  // 注释：物品定义由 inventory-system 拥有（definition-registry）
  // 注释：套装定义由 set-system 拥有（definition-registry）
  // 注释：状态效果定义由 status-system 拥有（definition-registry）
  // 注释：战斗效果定义库（战斗规则集插件消费；core 仅作通用数据桶，不认知语义）
  // 注释：战斗效果库由 combat-base 拥有（definition-registry）
  // 注释：能力定义由 ability-progression 拥有（definition-registry）
  // 注释：秘籍定义由 manual-system 拥有（definition-registry）
  // 注释：宝珠定义由 ability-progression 拥有（definition-registry）
  // 注释：任务
  // 注释：任务/场景定义由 quest-system 拥有（definition-registry）
  scripts: Map<string, string>
  // 注释：天赋定义由 ability-progression 拥有（definition-registry）
  // 注释：条件→获得 规则（gain-rule-system 消费）——插件默认层 + mod 定义层，按 id 去重（mod 胜出）
  // 注释：gain rule / achievement 定义由 gain-rule-system 拥有（definition-registry）
  // 注释：计数器定义（counter-system 消费）——插件默认层 + mod 定义层，按 id 去重（mod 胜出）
  // 注释：计数器/视图定义（owner: counter-system）
  // 注释：命名样式注册表由 dialogue-system 拥有（definition-registry）
  // 注释：关系定义由 character-system 拥有（definition-registry）
  // 注释：Phase H — H 系统
  // 注释：H 系数配置由 h-core 拥有（definition-registry）

    // 注释：NPC AI（npc-ai-system 消费）
    // 注释：NPC AI 数据由 npc-ai-system 拥有（definition-registry）

    // 注释：随机事件（random-event-system 消费）
    events: RandomEventDef[]

  // 注释：指令与 effect_blocks 由 h-core 拥有（definition-registry）

  // 注释：地图移动配置由 map-system 拥有（definition-registry）

  // 注释：待激活角色——spawn_condition 满足后才注册到 entity-system
  pendingSpawns?: PendingSpawn[]

  // 注释：mod 层文件定义的物品 id（revalidateItemUses 用）——use 未注册检查只在插件
  // 注册 use 后对 mod 层补跑（插件默认层物品的 use 由各自插件负责，不参与）
  // 注释：物品层 id 集合归 inventory-system

  // 注释：存档迁移 steps（audit-f 修复，2026-08-12）——mods/[mod]/migrations/*.toml 的
  // [[migrations]] 条目平铺合并；读档时 migrateSaveData 执行（此前零生产调用=迁移从未生效）
  migrations: MigrationStep[]
}

export interface PendingSpawn {
  id: string
  data: EntityData
  condition: string
}

// TODO(phase-x): 当 UI 加载 mod 时把 calendar 同步到 game-store

export type RawTomlMap = Record<string, string>
