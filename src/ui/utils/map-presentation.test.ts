import { describe, expect, it } from 'vitest'
import { buildTextMapView, presentLayout, toPolylinePoints } from './map-presentation'

const places = {
  square: { id: 'square', name: '广场', type: 'town', tags: ['public'] },
  inn: { id: 'inn', name: '酒馆', type: 'building', tags: ['rest'] },
  vault: { id: 'vault', name: '库房', type: 'room', tags: [] },
  road: { id: 'road', name: '山道', type: 'road', tags: [] },
}

describe('presentLayout', () => {
  it('节点名称/类型/标签来自目录，连线两端必须都在已解析节点集内', () => {
    const layout = {
      id: 'town',
      background: 'assets/town.png',
      zoomLevels: 3,
      nodes: [
        { place: 'square', name: '布局里的旧名', x: 0.1, y: 0.2, w: 0.2, h: 0.1 },
        { place: 'inn', name: '布局里的旧名2', x: 0.5, y: 0.5, w: 0.2, h: 0.1 },
        { place: 'ghost', name: '幽灵', x: 0, y: 0, w: 0.1, h: 0.1 },
      ],
      links: [
        { edgeId: 'e1', from: 'square', to: 'inn', points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }], zoom: [1, 2] as [number, number] },
        { edgeId: 'e2', from: 'square', to: 'ghost', points: [{ x: 0, y: 0 }, { x: 0.2, y: 0.2 }] },
        // 目录里有 road，但布局节点集中没有它：不能成为 PresentedLayout 连线
        { edgeId: 'e3', from: 'square', to: 'road', points: [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.8 }] },
      ],
    }
    const view = presentLayout(layout, (id) => (places as any)[id] ?? null)
    expect(view).not.toBeNull()
    expect(view!.nodes).toEqual([
      { place: 'square', name: '广场', type: 'town', tags: ['public'], x: 0.1, y: 0.2, w: 0.2, h: 0.1, zoom: [1, 3] },
      { place: 'inn', name: '酒馆', type: 'building', tags: ['rest'], x: 0.5, y: 0.5, w: 0.2, h: 0.1, zoom: [1, 3] },
    ])
    expect(view!.links).toEqual([
      { edgeId: 'e1', from: 'square', to: 'inn', points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }], zoom: [1, 2] },
    ])
  })

  it('目录中没有任何节点时返回 null，让 UI 回退文本模式', () => {
    const view = presentLayout({
      id: 'x', zoomLevels: 1,
      nodes: [{ place: 'ghost', x: 0, y: 0, w: 0.1, h: 0.1 }], links: [],
    }, () => null)
    expect(view).toBeNull()
  })
})

describe('buildTextMapView', () => {
  const edges = [
    { id: 'e-inn', from: 'square', to: 'inn', timeCost: 5 },
    { id: 'e-vault', from: 'square', to: 'vault', timeCost: 1, blockedMessage: '需要钥匙' },
    { id: 'e-road', from: 'square', to: 'road', timeCost: 20 },
  ]

  it('按耗时排序，显示开放出口耗时、阻碍消息与通用阻碍，不泄漏条件表达式', () => {
    const view = buildTextMapView({
      from: { id: 'square', name: '广场' },
      edges,
      places,
      plans: {
        inn: { ok: true, destination: 'inn', legs: [{ edgeId: 'e-inn', from: 'square', to: 'inn', timeCost: 5 }], totalMinutes: 5 },
        vault: { ok: false, reason: 'no_route', obstacles: [{ edgeId: 'e-vault', destination: 'vault', condition: 'traveler.talents.key == 1', message: '需要钥匙' }] },
        road: { ok: false, reason: 'no_route', obstacles: [{ edgeId: 'e-road', destination: 'road', condition: 'traveler.talents.fly == 1' }] },
      },
    })
    expect(view.placeName).toBe('广场')
    expect(view.exits).toEqual([
      { edgeId: 'e-vault', targetId: 'vault', targetName: '库房', targetType: 'room', status: 'blocked', timeCost: 1, blockedReason: '需要钥匙', clickable: false },
      { edgeId: 'e-inn', targetId: 'inn', targetName: '酒馆', targetType: 'building', status: 'open', timeCost: 5, clickable: true },
      { edgeId: 'e-road', targetId: 'road', targetName: '山道', targetType: 'road', status: 'blocked', timeCost: 20, blockedReason: '暂不可通行', clickable: false },
    ])
    expect(JSON.stringify(view)).not.toContain('traveler.talents')
    expect(JSON.stringify(view)).not.toContain('condition')
  })

  it('直线规划不是该出口时标为 detour，需多跳/绕行不可点击', () => {
    const view = buildTextMapView({
      from: { id: 'square', name: '广场' },
      edges: [{ id: 'e-road', from: 'square', to: 'road', timeCost: 20 }],
      places,
      plans: {
        road: {
          ok: true, destination: 'road', totalMinutes: 25,
          legs: [{ edgeId: 'e-inn', from: 'square', to: 'inn', timeCost: 5 }, { edgeId: 'e-other', from: 'inn', to: 'road', timeCost: 20 }],
        },
      },
    })
    expect(view.exits).toEqual([
      { edgeId: 'e-road', targetId: 'road', targetName: '山道', targetType: 'road', status: 'detour', timeCost: 20, detourMinutes: 25, clickable: false },
    ])
  })

  it('toPolylinePoints 输出合法 SVG polyline 坐标', () => {
    expect(toPolylinePoints([{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }])).toBe('10,20 50,50')
  })
})
