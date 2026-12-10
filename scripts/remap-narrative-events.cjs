#!/usr/bin/env node
// RETIRED（2026-12-11）：一次性迁移脚本，已完成使命；旧 talk 系统已删除，保留仅作历史参考，不再维护。
// 一次性迁移工具（Task 6 fix round）：把已应用的 instruction:<scene> 事件串改成
// scripts/narrative-event-map.json 里的新 id（如 instruction:time_stop_h → h:time_stop_h）。
// 默认 dry-run（只打印将修改的文件）；--apply 才写盘。
// 幂等：映射已应用后再次运行 changed = 0。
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

/** 只保留真正改变域的映射：[旧串, 新串]。 */
function buildRewrites(map) {
  return Object.entries(map)
    .filter(([scene, event]) => event !== `instruction:${scene}`)
    .map(([scene, event]) => [`event = "instruction:${scene}"`, `event = "${event}"`])
}

/** 单行重写（纯函数，测试用）。 */
function remapLine(line, rewrites) {
  for (const [from, to] of rewrites) {
    if (line.includes(from)) return line.split(from).join(to)
  }
  return line
}

function main() {
  const rewrites = buildRewrites(MAP)
  let changed = 0
  for (const file of walk(path.join(ROOT, 'src/plugins'))) {
    if (!file.split(path.sep).join('/').includes('/instructions/')) continue
    const original = fs.readFileSync(file, 'utf8')
    const next = original.split('\n').map(line => remapLine(line, rewrites)).join('\n')
    if (next !== original) {
      changed++
      if (APPLY) fs.writeFileSync(file, next)
      else console.log(`would change: ${path.relative(ROOT, file).split(path.sep).join('/')}`)
    }
  }
  console.log(`${APPLY ? 'changed' : 'would change'} ${changed} files`)
}

module.exports = { buildRewrites, remapLine }

if (require.main === module) main()
