#!/usr/bin/env node
// 一次性迁移工具（Task 6）：扫描所有 TOML 中的口上场景引用，按旧 talk-common
// behavior/ 目录分类，提议叙事事件 id。
//   - trigger_dialogue 的 params.scene
//   - chat_settle / apologize_settle 的 success_scene / fail_scene（Task 6 同一批迁移）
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

function findTriggerDialogue(node, out) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) return node.forEach(n => findTriggerDialogue(n, out))
  if (node.type === 'trigger_dialogue' && node.params?.scene) out.add(node.params.scene)
  if ((node.type === 'chat_settle' || node.type === 'apologize_settle') && node.params) {
    if (node.params.success_scene) out.add(node.params.success_scene)
    if (node.params.fail_scene) out.add(node.params.fail_scene)
  }
  for (const v of Object.values(node)) findTriggerDialogue(v, out)
}

const scenes = new Set()
for (const file of [...walk(path.join(ROOT, 'src/plugins')), ...walk(path.join(ROOT, 'mods'))]) {
  try { findTriggerDialogue(TOML.parse(fs.readFileSync(file, 'utf8')), scenes) } catch {}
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

const map = {}
for (const scene of [...scenes].sort()) {
  if (scene === 'greet') map[scene] = 'character:greet'
  else if (scene === 'enter') map[scene] = 'location:enter'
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
