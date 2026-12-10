#!/usr/bin/env node
// RETIRED（2026-12-11）：一次性迁移脚本，已完成使命；旧 talk 系统已删除，保留仅作历史参考，不再维护。
// 一次性迁移工具（Task 6）：指令 TOML 的 trigger_dialogue → narrative_emit。
//   type = "trigger_dialogue"  →  type = "narrative_emit"
//   scene = "x"                →  event = "<narrative-event-map.json 映射，缺省 instruction:x>"
// 默认 dry-run（只打印将修改的文件）；--apply 才写盘。
// 幂等：第二次运行不再有 trigger_dialogue，changed = 0。
const fs = require('node:fs')
const path = require('node:path')
const ROOT = path.resolve(__dirname, '..')
const MAP = require(path.join(ROOT, 'scripts/narrative-event-map.json')).scenes
const APPLY = process.argv.includes('--apply')

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, acc)
    else if (e.name.endsWith('.toml')) acc.push(full)
  }
  return acc
}

const toPosix = (p) => p.split(path.sep).join('/')

let changed = 0
for (const file of walk(path.join(ROOT, 'src/plugins'))) {
  if (!toPosix(file).includes('/instructions/')) continue
  const original = fs.readFileSync(file, 'utf8')
  const next = original.split('\n').map(line => {
    if (!line.includes('type = "trigger_dialogue"')) return line
    const sceneMatch = line.match(/scene\s*=\s*"([^"]+)"/)
    if (!sceneMatch) return line
    const event = MAP[sceneMatch[1]] ?? `instruction:${sceneMatch[1]}`
    return line
      .replace('type = "trigger_dialogue"', 'type = "narrative_emit"')
      .replace(/scene\s*=\s*"([^"]+)"/, `event = "${event}"`)
  }).join('\n')
  if (next !== original) {
    changed++
    if (APPLY) fs.writeFileSync(file, next)
    else console.log(`would change: ${toPosix(path.relative(ROOT, file))}`)
  }
}
console.log(`${APPLY ? 'changed' : 'would change'} ${changed} files`)
