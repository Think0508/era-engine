import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import type { EvaluationProfile } from '../evaluation-system/types'
import { chooseReactionAction } from './derive'
import { loadInteractionDefinitions } from './load'
import {
  clearPending,
  getPending,
  listPending,
  nextPendingId,
  putPending,
  restorePending,
  serializePending,
} from './state'
import type { InteractionDefinitions, InteractionActionRule, PendingReaction } from './types'

const DEFAULT_PATH = '/src/plugins/interaction-system/data/default/interaction.toml'

function defaultRaw(): string {
  return readFileSync('src/plugins/interaction-system/data/default/interaction.toml', 'utf8')
}

function loadDefaults(): InteractionDefinitions {
  return loadInteractionDefinitions({ [DEFAULT_PATH]: defaultRaw() }, 'x')
}

function loadRaw(raw: string): InteractionDefinitions {
  return loadInteractionDefinitions({ [DEFAULT_PATH]: raw }, 'x')
}

function profile(overrides: Partial<EvaluationProfile> = {}): EvaluationProfile {
  return {
    eventId: 'ev1',
    characterId: 'girl',
    counterpartId: 'player',
    dimensions: {
      threat_loss: 10,
      norm_conflict: 40,
      arousal: 40,
      social_face: 40,
      curiosity_opportunity: 40,
      attachment_love: 5,
      agency: 60,
      self_destruction: 40,
    },
    missingTraits: [],
    missingContexts: [],
    evidence: [],
    ...overrides,
  }
}

function pending(overrides: Partial<PendingReaction> = {}): PendingReaction {
  return {
    id: 'reaction:1',
    characterId: 'girl',
    sourceEventId: 'exposure:1',
    counterpartId: 'player',
    dueAt: 500,
    reactionDelayMinutes: 30,
    actionId: null,
    createdAt: 470,
    ...overrides,
  }
}

describe('interaction-system 规则/派生/状态', () => {
  beforeEach(() => clearPending())

  it('默认规则可加载，行动引用通用执行器 id', () => {
    const defs = loadDefaults()
    expect(Object.keys(defs.actions).sort()).toEqual(['confront', 'gossip'])
    expect(defs.actions.confront.executor).toBe('wait_for_target')
    expect(defs.actions.gossip.executor).toBe('share_information')
  })

  it('规则校验错误明确带 interaction.toml 前缀；executor 允许插件自定义 id', () => {
    expect(() => loadRaw('[actions.x]\nbase = 1\n')).toThrow('executor 必须是非空字符串')
    expect(() => loadRaw('[actions.x]\nexecutor = "  "\n')).toThrow('executor 必须是非空字符串')
    expect(() => loadRaw('[actions.x]\nexecutor = "custom"\nthreshold = 120\n')).toThrow('threshold')
    expect(() => loadRaw('[actions.x]\nexecutor = "custom"\nfoo = 1\n')).toThrow('未知字段')
    expect(() => loadRaw('actions = 1\n')).toThrow('interaction.toml: actions 必须是表')
    expect(loadRaw('[actions.x]\nexecutor = "custom"\n').actions.x.executor).toBe('custom')
  })

  it('行动评分按维度/特质计算，高门槛行动不可用，选最高可用行动', () => {
    const defs = loadDefaults()
    const readTrait = (charId: string, role: string) => {
      if (charId !== 'girl') return null
      if (role === 'playfulness') return 85
      if (role === 'shame') return 20
      if (role === 'resolve') return 30
      if (role === 'self_esteem') return 40
      return null
    }
    const choice = chooseReactionAction(profile(), defs, readTrait)
    expect(choice.actionId).toBe('gossip')
    const gossip = choice.scores.find(s => s.actionId === 'gossip')!
    expect(gossip.available).toBe(true)
    expect(choice.score).toBe(gossip.score)
  })

  it('行动引用的评价维度缺失时显式抛错', () => {
    const defs: InteractionDefinitions = {
      actions: {
        x: { executor: 'wait_for_target', dimensions: { missing_dim: 1 } } as InteractionActionRule,
      },
    }
    expect(() => chooseReactionAction(profile({ dimensions: {} }), defs, () => null)).toThrow(
      "评价维度 'missing_dim' 不存在",
    )
  })

  it('pending 分配稳定 id、深拷贝读写、过滤与序列化往返', () => {
    expect(nextPendingId()).toBe('reaction:1')
    const a = putPending(pending())
    const b = putPending(pending({ id: nextPendingId(), characterId: 'guard', sourceEventId: 'exposure:2' }))
    expect(b.id).toBe('reaction:2')
    a.characterId = 'mutated'
    expect(getPending('reaction:1')?.characterId).toBe('girl')
    expect(listPending({ characterId: 'girl' })).toHaveLength(1)
    expect(listPending({ sourceEventId: 'exposure:2' })).toHaveLength(1)

    const snapshot = serializePending()
    clearPending()
    restorePending(snapshot)
    expect(listPending()).toHaveLength(2)
  })

  it('restore 非法数据原子失败并保留旧状态', () => {
    putPending(pending())
    expect(() => restorePending({} as unknown)).toThrow('restore 数据必须是数组')
    expect(() => restorePending([pending(), pending()])).toThrow('重复 pending')
    expect(listPending()).toHaveLength(1)
    expect(getPending('reaction:1')?.characterId).toBe('girl')
  })
})
