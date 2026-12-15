import type { NtrView, NtrViewInput } from './types'

export function deriveNtrView(input: NtrViewInput): NtrView {
  const { stakeholderStake: a, bondedStake: b, bondedToOther, awareness } = input

  // 只认 bonded → other 方向的卷入；第三者对 bonded 的单相思不构成 NTR。
  const involvement = {
    romantic: bondedToOther.romantic,
    sexual: bondedToOther.sexual,
    partner: bondedToOther.partner,
  }
  const hasInvolvement = involvement.romantic > 0 || involvement.sexual > 0 || involvement.partner > 0
  const hasStake = a.romantic > 0 || a.sexual > 0 || a.partner > 0 || a.exclusiveExpectation > 0
  // 双方都声明了关系类型才算「已确认关系」；单边声明视为未确认 → BSS。
  const recognizedBond = a.relationTypes.length > 0 && b.relationTypes.length > 0
  const ntrFamily = hasStake && hasInvolvement
  const mutualPartner = a.partner > 0 && b.partner > 0
  const exclusive = a.exclusiveExpectation > 0 && b.exclusiveExpectation > 0
  const breach = ntrFamily && mutualPartner && exclusive
  const bss = ntrFamily && !recognizedBond

  return {
    ntrFamily,
    bss,
    breach,
    mutualPartner,
    objective: ntrFamily,
    subjective: ntrFamily && awareness !== 'unknown',
    awareness,
    stakeholderStake: a,
    involvement,
  }
}
