// 武侠 mod 服装定义的可加载性：补充样式/材质必须能被 clothing-system 的真实 loader 合并。
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { loadClothingCatalog } from '../../src/plugins/clothing-system/load'

const root = join(__dirname, '..', '..')
const defaultDir = join(root, 'src', 'plugins', 'clothing-system', 'data', 'default')
const modDir = join(__dirname, 'definitions')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (p.endsWith('.toml')) out.push(p)
  }
  return out
}

function buildMap(): Record<string, string> {
  const map: Record<string, string> = {}
  for (const p of walk(defaultDir)) {
    map['/plugins/clothing-system/data/default/' + relative(defaultDir, p).replaceAll('\\', '/')] = readFileSync(p, 'utf-8')
  }
  for (const p of walk(modDir)) {
    map['/mods/武侠/definitions/' + relative(modDir, p).replaceAll('\\', '/')] = readFileSync(p, 'utf-8')
  }
  return map
}

describe('武侠 mod 服装数据', () => {
  it('补充样式全部进入目录，且默认样式照常可用', () => {
    const catalog = loadClothingCatalog(buildMap(), '武侠')
    const added = ['蒙古袍', '劲装', '夜行衣', '草鞋', '布袜', '玉佩', '道冠', '长剑', '古琴', '软鞭', '八卦刀',
      '乞丐装', '旗装', '回部长裙', '苗疆裙', '花盆底鞋', '旗头', '帷帽', '中衣', '方巾', '兜鍪', '瓜皮帽',
      '金笛', '屠龙刀', '打狗棒', '铁胆', '禅杖', '胡琴', '蛇杖', '玉箫', '绣花针', '金蛇锥', '喇嘛袍', '铁杖', '铁头面具', '判官笔',
      '哭丧棒', '玄铁重剑', '熟铜棍', '清制朝服', '清制朝冠']
    for (const id of added) expect(catalog.styles.get(id), id).toBeDefined()
    // 默认库按唯一样式 id 计数（同 id 可能跨文件重复定义）
    const defaults = new Set<string>()
    for (const p of walk(defaultDir)) {
      for (const line of readFileSync(p, 'utf-8').split('\n')) {
        const m = line.match(/^\[styles\."(.+)"\]/)
        if (m) defaults.add(m[1])
      }
    }
    expect(catalog.styles.size).toBe(defaults.size + added.length)
    expect(catalog.materials.get('草编')).toBeDefined()
    expect(catalog.materials.get('玉石')).toBeDefined()
    expect(catalog.styles.get('道袍')).toBeDefined()
    expect(catalog.styles.get('肚兜')).toBeDefined()
  })
})
