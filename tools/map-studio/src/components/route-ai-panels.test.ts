// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import type { Component } from 'vue'
import RouteTesterPanel from './RouteTesterPanel.vue'
import AiAssistantModal from './AiAssistantModal.vue'
import type {
  AiPackRequest,
  AiPackResponse,
  AiParseResponse,
  ApiErrorResponse,
  DiagnosticDto,
  ModWorkspaceDto,
  Operation,
  RouteRequestDto,
  RouteResponseDto,
} from '../../shared/contracts'
import type { Selection } from '../types'

function makeWorkspace(): ModWorkspaceDto {
  return {
    modName: 'demo',
    displayLabel: '示例模组',
    metaId: 'demo',
    metaIdValid: true,
    startingLocation: 'a',
    version: 'v1',
    loadedAt: 1,
    mapFiles: [],
    places: [],
    regions: [],
    edgeDeclarations: [],
    layouts: [],
    compiled: {
      nodes: [
        {
          kind: 'region',
          id: 'r1',
          name: '老城',
          type: 'district',
          tags: [],
          parent: null,
          defaultEntry: 'a',
        },
        { kind: 'place', id: 'a', name: '客栈', type: 'inn', tags: [], parent: 'r1' },
        { kind: 'place', id: 'b', name: '药铺', type: 'shop', tags: [], parent: 'r1' },
      ],
      edges: [
        {
          id: 'a_to_b',
          from: 'a',
          to: 'b',
          timeCost: 15,
          condition: 'traveler.factions.gumu != false',
          blockedMessage: '守卫拦住了去路。',
          sourceFile: 'mods/demo/maps/edges/e.toml',
          declarationId: 'a_to_b',
          direction: 'single',
        },
      ],
      layouts: [],
    },
    diagnostics: [],
    manifest: { files: [], directories: [] },
  }
}

const diagnosticFixture: DiagnosticDto = {
  severity: 'warning',
  category: 'isolated',
  file: 'mods/demo/maps/places/a.toml',
  path: 'places[0]',
  entry: { kind: 'place', id: 'a' },
  message: '地点孤立',
  suggestion: '添加通道',
}

interface RouteProps {
  workspace: ModWorkspaceDto
  result: RouteResponseDto | null
  loading: boolean
  error: ApiErrorResponse | null
  activeLegEdgeId?: string | null
}

let mountedApp: ReturnType<typeof createApp> | null = null
let host: HTMLDivElement | null = null

afterEach(() => {
  mountedApp?.unmount()
  mountedApp = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function mountRoute(initial: Partial<RouteProps> = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const props = reactive<RouteProps>({
    workspace: makeWorkspace(),
    result: null,
    loading: false,
    error: null,
    activeLegEdgeId: null,
    ...initial,
  })
  const runRoute = vi.fn()
  const locateEdge = vi.fn()
  const close = vi.fn()
  const app = createApp({
    render: () =>
      h(RouteTesterPanel as unknown as Component, {
        workspace: props.workspace,
        result: props.result,
        loading: props.loading,
        error: props.error,
        activeLegEdgeId: props.activeLegEdgeId,
        onRunRoute: runRoute,
        onLocateEdge: locateEdge,
        onClose: close,
      }),
  })
  app.mount(host)
  mountedApp = app
  return { host, props, runRoute, locateEdge, close }
}

function setValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
  const exact = buttons.find((button) => (button.textContent ?? '').trim() === text)
  if (exact) return exact
  const found = buttons.find((button) => (button.textContent ?? '').includes(text))
  if (!found) throw new Error(`button not found: ${text}`)
  return found
}

function click(el: Element): void {
  ;(el as HTMLElement).click()
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('RouteTesterPanel', () => {
  it('emits an exact RouteRequestDto with a faction traveler', async () => {
    const { host: container, runRoute } = mountRoute()
    setValue(container.querySelector('#route-from')!, 'a')
    setValue(container.querySelector('#route-target')!, 'b')
    setValue(container.querySelector('#route-traveler-template')!, 'faction')
    await nextTick()
    setValue(container.querySelector('#route-faction-slug')!, 'gumu')
    setValue(container.querySelector('#route-faction-rank')!, '弟子')
    click(buttonByText(container, '试算路线'))
    await nextTick()

    expect(runRoute).toHaveBeenCalledTimes(1)
    const request = runRoute.mock.calls[0]![0] as RouteRequestDto
    expect(request).toEqual({
      modName: 'demo',
      from: 'a',
      target: 'b',
      atMinutes: 480,
      actorId: 'player',
      traveler: { factions: { gumu: '弟子' } },
    })
    expect(Object.keys(request).sort()).toEqual([
      'actorId',
      'atMinutes',
      'from',
      'modName',
      'target',
      'traveler',
    ])
  })

  it('shows an inline error and does not emit when faction rank is empty', async () => {
    const { host: container, runRoute } = mountRoute()
    setValue(container.querySelector('#route-from')!, 'a')
    setValue(container.querySelector('#route-target')!, 'b')
    setValue(container.querySelector('#route-traveler-template')!, 'faction')
    await nextTick()
    setValue(container.querySelector('#route-faction-slug')!, 'gumu')
    setValue(container.querySelector('#route-faction-rank')!, '')
    click(buttonByText(container, '试算路线'))
    await nextTick()

    expect(runRoute).not.toHaveBeenCalled()
    expect(container.textContent).toContain('势力 rank 必须是非空字符串')
    expect(container.querySelector('.field-error')).not.toBeNull()
  })

  it('validates custom JSON inline and emits a custom traveler object when valid', async () => {
    const { host: container, runRoute } = mountRoute()
    setValue(container.querySelector('#route-from')!, 'a')
    setValue(container.querySelector('#route-target')!, 'r1')
    setValue(container.querySelector('#route-traveler-template')!, 'custom')
    await nextTick()
    const custom = container.querySelector<HTMLTextAreaElement>('#route-traveler-json')!
    setValue(custom, '[]')
    click(buttonByText(container, '试算路线'))
    await nextTick()
    expect(runRoute).not.toHaveBeenCalled()
    expect(container.textContent).toContain('必须是 JSON 对象')

    setValue(custom, '{"id":"npc"}')
    const player = container.querySelector<HTMLTextAreaElement>('#route-player-json')!
    setValue(player, '{"talents":{"fly":1}}')
    click(buttonByText(container, '试算路线'))
    await nextTick()
    expect(runRoute).toHaveBeenCalledTimes(1)
    expect(runRoute.mock.calls[0]![0]).toEqual({
      modName: 'demo',
      from: 'a',
      target: 'r1',
      atMinutes: 480,
      actorId: 'player',
      traveler: { id: 'npc' },
      player: { talents: { fly: 1 } },
    })
  })

  it('accepts valid numeric minutes and rejects negative, decimal, empty and non-numeric input without throwing', async () => {
    const { host: container, runRoute } = mountRoute()
    setValue(container.querySelector('#route-from')!, 'a')
    setValue(container.querySelector('#route-target')!, 'b')
    const minutes = container.querySelector<HTMLInputElement>('#route-at-minutes')!
    setValue(minutes, '120')
    click(buttonByText(container, '试算路线'))
    await nextTick()
    expect(runRoute).toHaveBeenCalledTimes(1)
    expect((runRoute.mock.calls[0]![0] as RouteRequestDto).atMinutes).toBe(120)
    expect(container.querySelector('#route-at-minutes ~ .field-error')).toBeNull()

    for (const invalid of ['-5', '1.5', '', 'abc']) {
      setValue(minutes, invalid)
      click(buttonByText(container, '试算路线'))
      await nextTick()
      const error = container.querySelector('#route-at-minutes')!.parentElement!.querySelector('.field-error')
      expect(error?.textContent).toContain('非负整数')
      expect(runRoute).toHaveBeenCalledTimes(1)
    }
  })

  it('auto-opens advanced player JSON details when player validation fails', async () => {
    const { host: container, runRoute } = mountRoute()
    setValue(container.querySelector('#route-from')!, 'a')
    setValue(container.querySelector('#route-target')!, 'b')
    const details = container.querySelector<HTMLDetailsElement>('details.advanced-json')!
    expect(details.open).toBe(false)
    const player = container.querySelector<HTMLTextAreaElement>('#route-player-json')!
    setValue(player, '[]')
    click(buttonByText(container, '试算路线'))
    await nextTick()
    expect(runRoute).not.toHaveBeenCalled()
    expect(details.open).toBe(true)
    expect(details.querySelector('.field-error')?.textContent).toContain('必须是 JSON 对象或 null')
  })

  it('renders legs, shows developer condition details, highlights the active leg and emits locate-edge', async () => {
    const result: RouteResponseDto = {
      ok: true,
      result: {
        ok: true,
        actorId: 'player',
        atMinutes: 480,
        from: 'a',
        fromName: '客栈',
        target: 'b',
        targetName: '药铺',
        destination: 'b',
        destinationName: '药铺',
        totalMinutes: 15,
        legs: [
          {
            edgeId: 'a_to_b',
            from: 'a',
            fromName: '客栈',
            to: 'b',
            toName: '药铺',
            timeCost: 15,
            condition: 'traveler.factions.gumu != false',
            blockedMessage: '守卫拦住了去路。',
          },
        ],
      },
    }
    const { host: container, locateEdge } = mountRoute({
      result,
      activeLegEdgeId: 'a_to_b',
    })
    const text = container.textContent ?? ''
    expect(text).toContain('药铺')
    expect(text).toContain('15 分钟')
    expect(text).toContain('a_to_b')
    expect(text).toContain('traveler.factions.gumu != false')
    expect(text).toContain('守卫拦住了去路。')
    const leg = container.querySelector<HTMLButtonElement>('.leg-item')
    expect(leg).not.toBeNull()
    expect(leg!.classList.contains('is-active')).toBe(true)
    click(leg!)
    expect(locateEdge).toHaveBeenCalledWith('a_to_b')
  })

  it('renders an unreachable result as a normal failure card with reason and obstacles', () => {
    const result: RouteResponseDto = {
      ok: true,
      result: {
        ok: false,
        actorId: 'player',
        atMinutes: 480,
        from: 'a',
        fromName: '客栈',
        target: 'b',
        targetName: '药铺',
        reason: 'no_route',
        obstacles: [
          {
            edgeId: 'a_gate',
            destination: 'g',
            destinationName: '城门',
            condition: 'game.time.hour >= 20',
            message: '城门已关',
          },
        ],
      },
    }
    const { host: container } = mountRoute({ result })
    const text = container.textContent ?? ''
    expect(text).toContain('无可用路线')
    expect(text).toContain('城门')
    expect(text).toContain('a_gate')
    expect(text).toContain('game.time.hour >= 20')
    expect(text).toContain('城门已关')
    expect(container.querySelector('.result-failure')).not.toBeNull()
  })

  it('renders API errors inline and emits close from the header button', () => {
    const error: ApiErrorResponse = {
      ok: false,
      code: 'validation_failed',
      message: '路线请求失败',
      suggestions: ['请检查起点与目标'],
    }
    const { host: container, close } = mountRoute({ error })
    const text = container.textContent ?? ''
    expect(text).toContain('路线请求失败')
    expect(text).toContain('请检查起点与目标')
    expect(text).toContain('结果会在这里显示')
    click(container.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!)
    expect(close).toHaveBeenCalledTimes(1)
  })
})

interface AiProps {
  open: boolean
  workspace: ModWorkspaceDto
  selection: Selection | null
  scopeId: string | null
  diagnostics?: DiagnosticDto[]
  pack: AiPackResponse | null
  parseResult: AiParseResponse | null
  loading: boolean
  error: ApiErrorResponse | null
}

function mountAi(initial: Partial<AiProps> = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const props = reactive<AiProps>({
    open: true,
    workspace: makeWorkspace(),
    selection: { kind: 'place', id: 'a' },
    scopeId: 'r1',
    diagnostics: [diagnosticFixture],
    pack: null,
    parseResult: null,
    loading: false,
    error: null,
    ...initial,
  })
  const requestPack = vi.fn()
  const parseText = vi.fn()
  const applyOperations = vi.fn()
  const close = vi.fn()
  const app = createApp({
    render: () =>
      h(AiAssistantModal as unknown as Component, {
        open: props.open,
        workspace: props.workspace,
        selection: props.selection,
        scopeId: props.scopeId,
        diagnostics: props.diagnostics,
        pack: props.pack,
        parseResult: props.parseResult,
        loading: props.loading,
        error: props.error,
        onRequestPack: requestPack,
        onParseText: parseText,
        onApplyOperations: applyOperations,
        onClose: close,
      }),
  })
  app.mount(host)
  mountedApp = app
  return { host, props, requestPack, parseText, applyOperations, close }
}

describe('AiAssistantModal', () => {
  it('emits request-pack with exact selection booleans, null scope and merged custom node ids', async () => {
    const { host: container, requestPack } = mountAi()
    await nextTick()
    const generate = buttonByText(container, '生成任务包')
    expect(generate.disabled).toBe(true)

    setValue(container.querySelector('#ai-user-text')!, '加一个药铺')
    const scopeToggle = container.querySelector<HTMLInputElement>('#ai-context-scope')!
    const nodeToggle = container.querySelector<HTMLInputElement>('#ai-context-selected')!
    const diagnosticsToggle = container.querySelector<HTMLInputElement>('#ai-context-diagnostics')!
    expect(nodeToggle.checked).toBe(true)
    expect(scopeToggle.checked).toBe(true)
    expect(diagnosticsToggle.checked).toBe(false)
    click(nodeToggle)
    click(scopeToggle)
    click(diagnosticsToggle)
    setValue(container.querySelector('#ai-custom-nodes')!, ' x, b , x ')
    await nextTick()
    click(buttonByText(container, '生成任务包'))
    await nextTick()

    expect(requestPack).toHaveBeenCalledTimes(1)
    const request = requestPack.mock.calls[0]![0] as AiPackRequest
    expect(request).toEqual({
      modName: 'demo',
      userText: '加一个药铺',
      selection: {
        selectedNodeIds: ['x', 'b'],
        selectedEdgeIds: [],
        scopeId: null,
        includeRelatedEdges: true,
        includeDiagnostics: true,
      },
    })
    expect(Object.keys(request.selection).sort()).toEqual([
      'includeDiagnostics',
      'includeRelatedEdges',
      'scopeId',
      'selectedEdgeIds',
      'selectedNodeIds',
    ])
  })

  it('includes the selected edge id only when the edge checkbox is checked', async () => {
    const { host: container, requestPack } = mountAi({
      selection: { kind: 'edge', id: 'a_to_b' },
      scopeId: null,
    })
    await nextTick()
    setValue(container.querySelector('#ai-user-text')!, '修改通道')
    await nextTick()
    click(buttonByText(container, '生成任务包'))
    await nextTick()
    expect(requestPack.mock.calls[0]![0]).toEqual({
      modName: 'demo',
      userText: '修改通道',
      selection: {
        selectedNodeIds: [],
        selectedEdgeIds: ['a_to_b'],
        scopeId: null,
        includeRelatedEdges: true,
        includeDiagnostics: false,
      },
    })

    const edgeToggle = container.querySelector<HTMLInputElement>('#ai-context-edge')!
    click(edgeToggle)
    await nextTick()
    click(buttonByText(container, '生成任务包'))
    await nextTick()
    expect(
      (requestPack.mock.calls[1]![0] as AiPackRequest).selection.selectedEdgeIds,
    ).toEqual([])
  })

  it('displays the pack preview, copies with clipboard fallback errors and downloads markdown', async () => {
    const pack: AiPackResponse = {
      ok: true,
      markdown: '# 任务包\n内容',
      suggestedFilename: 'map-task.md',
      includedNodeIds: ['a', 'b'],
      includedEdgeIds: ['a_to_b'],
    }
    const { host: container } = mountAi({ pack })
    await nextTick()
    const text = container.textContent ?? ''
    expect(text).toContain('# 任务包')
    expect(text).toContain('2 个节点')
    expect(text).toContain('1 条通道')

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    click(buttonByText(container, '复制任务包'))
    await flush()
    await nextTick()
    expect(writeText).toHaveBeenCalledWith('# 任务包\n内容')
    expect(container.textContent).toContain('已复制任务包')
    expect(container.querySelector('.copy-status')?.classList.contains('is-success')).toBe(true)

    writeText.mockRejectedValueOnce(new Error('denied'))
    click(buttonByText(container, '复制任务包'))
    await flush()
    await nextTick()
    expect(container.textContent).toContain('无法访问剪贴板，请手动复制')
    const failedStatus = container.querySelector('.copy-status')
    expect(failedStatus?.classList.contains('is-error')).toBe(true)
    expect(failedStatus?.classList.contains('is-success')).toBe(false)

    let blobArg: Blob | null = null
    const createObjectURL = vi.fn((blob: Blob) => {
      blobArg = blob
      return 'blob:mock'
    })
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    let downloadedName = ''
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedName = this.download
      })
    click(buttonByText(container, '下载 .md'))
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(blobArg).not.toBeNull()
    expect(blobArg!.type).toContain('text/markdown')
    expect(downloadedName).toBe('map-task.md')
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock')
  })

  it('cleans up the fallback copy textarea and marks failure when execCommand throws', async () => {
    const pack: AiPackResponse = {
      ok: true,
      markdown: '# 任务包\n内容',
      suggestedFilename: 'map-task.md',
      includedNodeIds: ['a'],
      includedEdgeIds: [],
    }
    const { host: container } = mountAi({ pack })
    await nextTick()
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    const originalExec = document.execCommand
    const execMock = vi.fn(() => {
      throw new Error('exec failed')
    })
    Object.defineProperty(document, 'execCommand', {
      value: execMock,
      configurable: true,
      writable: true,
    })
    try {
      const textareaCountBefore = document.querySelectorAll('textarea').length
      click(buttonByText(container, '复制任务包'))
      await flush()
      await nextTick()
      expect(execMock).toHaveBeenCalledWith('copy')
      const status = container.querySelector('.copy-status')
      expect(status?.textContent).toContain('无法访问剪贴板，请手动复制')
      expect(status?.classList.contains('is-error')).toBe(true)
      expect(status?.classList.contains('is-success')).toBe(false)
      expect(document.querySelectorAll('textarea').length).toBe(textareaCountBefore)
    } finally {
      Object.defineProperty(document, 'execCommand', {
        value: originalExec,
        configurable: true,
        writable: true,
      })
    }
  })

  it('wires tabs with aria-controls and switches with ArrowLeft/ArrowRight', async () => {
    const { host: container } = mountAi()
    await nextTick()
    const packTab = container.querySelector<HTMLButtonElement>('#ai-tab-pack')!
    const importTab = container.querySelector<HTMLButtonElement>('#ai-tab-import')!
    expect(packTab).not.toBeNull()
    expect(importTab).not.toBeNull()
    expect(packTab.getAttribute('aria-controls')).toBe('ai-panel-pack')
    expect(importTab.getAttribute('aria-controls')).toBe('ai-panel-import')
    const packPanel = container.querySelector('#ai-panel-pack')
    expect(packPanel?.getAttribute('role')).toBe('tabpanel')
    expect(packPanel?.getAttribute('aria-labelledby')).toBe('ai-tab-pack')
    expect(packTab.getAttribute('aria-selected')).toBe('true')

    packTab.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(importTab.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelector('#ai-panel-import')?.getAttribute('aria-labelledby')).toBe(
      'ai-tab-import',
    )
    expect(document.activeElement).toBe(importTab)

    importTab.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(packTab.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(packTab)
  })

  it('traps forward Tab when focus is outside the dialog', async () => {
    const { host: container } = mountAi()
    await nextTick()
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!
    const outside = document.createElement('button')
    outside.textContent = '外部按钮'
    document.body.appendChild(outside)
    outside.focus()
    expect(document.activeElement).toBe(outside)
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    )
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(outside)
  })

  it('switches to the import tab and emits parse-text with pasted text', async () => {
    const { host: container, parseText } = mountAi()
    await nextTick()
    click(buttonByText(container, '导入 AI 结果'))
    await nextTick()
    const paste = container.querySelector<HTMLTextAreaElement>('#ai-parse-text')!
    setValue(paste, '{"operations":[]}')
    await nextTick()
    const parseButton = buttonByText(container, '解析 AI 结果')
    expect(parseButton.disabled).toBe(false)
    click(parseButton)
    await nextTick()
    expect(parseText).toHaveBeenCalledWith('{"operations":[]}')
  })

  it('displays parsed summary, warnings and operations and emits only the operations array', async () => {
    const operation: Operation = {
      op: 'upsert_place',
      targetFile: 'maps/places/a.toml',
      place: { id: 'new_place', name: '新地点', type: 'shop', tags: [], parent: null, access_condition: null },
    }
    const parseResult: AiParseResponse = {
      ok: true,
      summary: null,
      operations: [operation],
      warnings: ['存在未使用的字段'],
    }
    const { host: container, applyOperations } = mountAi({ parseResult })
    await nextTick()
    click(buttonByText(container, '导入 AI 结果'))
    await nextTick()
    const text = container.textContent ?? ''
    expect(text).toContain('未提供摘要')
    expect(text).toContain('存在未使用的字段')
    expect(text).toContain('new_place')
    expect(text).toContain('upsert_place')
    expect(container.querySelector('pre.operations-json')?.textContent).toContain('new_place')

    click(buttonByText(container, '加入操作栈并预览'))
    await nextTick()
    expect(applyOperations).toHaveBeenCalledTimes(1)
    const payload = applyOperations.mock.calls[0]![0] as Operation[]
    expect(payload).toEqual([operation])
    expect(Array.isArray(payload)).toBe(true)
    expect(Object.keys(payload as unknown as object).sort()).toEqual(['0'])
  })

  it('renders parse errors with line, column, offset and suggestions inline', async () => {
    const error: ApiErrorResponse = {
      ok: false,
      code: 'invalid_ai_format',
      message: 'JSON 格式错误',
      details: { line: 4, column: 1, offset: 31 },
      suggestions: ['请只粘贴 JSON 对象'],
    }
    const { host: container } = mountAi({ error })
    await nextTick()
    click(buttonByText(container, '导入 AI 结果'))
    await nextTick()
    const text = container.textContent ?? ''
    expect(text).toContain('无法解析 AI 结果')
    expect(text).toContain('JSON 格式错误')
    expect(text).toContain('第 4 行')
    expect(text).toContain('第 1 列')
    expect(text).toContain('31')
    expect(text).toContain('请只粘贴 JSON 对象')
    expect(container.textContent).not.toContain('加入操作栈并预览')
  })

  it('closes with the close button and Escape, and moves focus into the dialog', async () => {
    const { host: container, close } = mountAi()
    await nextTick()
    const dialog = container.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(document.activeElement).toBe(container.querySelector('#ai-user-text'))

    dialog!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(close).toHaveBeenCalledTimes(1)

    click(container.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!)
    expect(close).toHaveBeenCalledTimes(2)
  })
})
