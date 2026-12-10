#!/usr/bin/env node
// RETIRED（2026-12-11）：一次性迁移脚本，已完成使命；旧 talk 系统已删除，保留仅作历史参考，不再维护。
// 一次性迁移工具（Task 6）：扫描所有 TOML 中的口上场景引用，按旧 talk-common
// behavior/ 目录分类，提议叙事事件 id。
//   - trigger_dialogue 的 params.scene
//   - chat_settle / apologize_settle 的 success_scene / fail_scene（Task 6 同一批迁移）
//   - 已迁移的 narrative_emit 的 params.event（取 ":" 后的 scene 名，保证迁移前后
//     重复运行得到同一份映射；否则迁移后重扫只剩空表）
// 输出：stdout 为 { "scenes": { "<scene>": "<eventId>" } } JSON；分类备注走 stderr。
const fs = require('node:fs')
const path = require('node:path')
const TOML = require('@iarna/toml')
const ROOT = path.resolve(__dirname, '..')

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, acc)
    else if (e.name.endsWith('.toml')) acc.push(full)
  }
  return acc
}

function findSceneRefs(node, out) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) return node.forEach(n => findSceneRefs(n, out))
  if (node.type === 'trigger_dialogue' && node.params?.scene) out.add(node.params.scene)
  if (node.type === 'narrative_emit' && typeof node.params?.event === 'string') {
    const sep = node.params.event.indexOf(':')
    if (sep > 0) out.add(node.params.event.slice(sep + 1))
  }
  if ((node.type === 'chat_settle' || node.type === 'apologize_settle') && node.params) {
    if (node.params.success_scene) out.add(node.params.success_scene)
    if (node.params.fail_scene) out.add(node.params.fail_scene)
    // 已迁移形态：success_event / fail_event（同 narrative_emit，取 ":" 后的 scene）
    for (const eventId of [node.params.success_event, node.params.fail_event]) {
      if (typeof eventId !== 'string') continue
      const sep = eventId.indexOf(':')
      if (sep > 0) out.add(eventId.slice(sep + 1))
    }
  }
  for (const v of Object.values(node)) findSceneRefs(v, out)
}

const scenes = new Set()
for (const file of [...walk(path.join(ROOT, 'src/plugins')), ...walk(path.join(ROOT, 'mods'))]) {
  try { findSceneRefs(TOML.parse(fs.readFileSync(file, 'utf8')), scenes) } catch {}
}

const behaviorRoot = path.join(ROOT, 'src/plugins/talk-common-system/data/default/talk-common/behavior')
const hScenes = new Set()
const knownScenes = new Set()
for (const file of walk(behaviorRoot)) {
  const rel = path.relative(behaviorRoot, file).split(path.sep).join('/')
  const scene = path.basename(file, '.toml')
  knownScenes.add(scene)
  if (rel.startsWith('sex/')) hScenes.add(scene)
}

// 人工审核（Task 6 map review）：以下 scene 属 H 内容，但旧 behavior 文件缺失或不在 sex/ 下。
// 固定覆盖，保证重新生成映射结果稳定（不要靠手改 JSON）。
const DOMAIN_OVERRIDES = {
  time_stop_h: 'h:time_stop_h',
  unconscious_h: 'h:unconscious_h',
  unconscious_h_end: 'h:unconscious_h_end',
  sleep_obscenity: 'h:sleep_obscenity',
  stop_sleep_obscenity: 'h:stop_sleep_obscenity',
  exhibitionism_sex_end: 'h:exhibitionism_sex_end',
}

const map = {}
for (const scene of [...scenes].sort()) {
  if (scene === 'greet') map[scene] = 'character:greet'
  else if (scene === 'enter') map[scene] = 'location:enter'
  else if (DOMAIN_OVERRIDES[scene]) map[scene] = DOMAIN_OVERRIDES[scene]
  else if (hScenes.has(scene)) map[scene] = `h:${scene}`
  else map[scene] = `instruction:${scene}`
}

// 人工审核辅助（stderr，不污染 stdout JSON）
for (const scene of [...scenes].sort()) {
  if (!knownScenes.has(scene)) console.error(`[no legacy behavior file] ${scene} -> ${map[scene]}`)
}
const sexLikeOutsideSex = [...scenes].filter(s => !hScenes.has(s) && /sex|womb|cervix|anal|vagina|penis|clitoris|nipple|blowjob|handjob|paizuri|orgasm|ejaculat/.test(s))
if (sexLikeOutsideSex.length) console.error(`[looks H but not under sex/] ${sexLikeOutsideSex.sort().join(', ')}`)
console.error(`[count] ${Object.keys(map).length} scenes`)

console.log(JSON.stringify({ scenes: map }, null, 2))
