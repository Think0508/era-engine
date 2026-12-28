// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClientError, StudioApiClient, createStudioApi, readStudioToken } from './api'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('readStudioToken', () => {
  afterEach(() => {
    document.head.innerHTML = ''
  })

  it('reads the server-injected token meta and tolerates a missing meta or document', () => {
    expect(readStudioToken()).toBe('')
    expect(readStudioToken({ querySelector: () => null } as unknown as Document)).toBe('')
    document.head.innerHTML = '<meta name="map-studio-token" content="tok-123">'
    expect(readStudioToken()).toBe('tok-123')
  })
})

describe('StudioApiClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    document.head.innerHTML = ''
  })

  it('reads the token meta, encodes mod path, sends JSON POST and maps errors', async () => {
    document.head.innerHTML = '<meta name="map-studio-token" content="tok">'
    expect(readStudioToken()).toBe('tok')
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          ok: true,
          status: 'impact_required',
          impact: {
            nodes: [],
            edges: [],
            defaultEntries: [],
            placeReferences: [],
            layoutReferences: [],
            requiresConfirmation: true,
            suggestedCleanupOperations: [],
          },
          diagnostics: [],
          previewId: null,
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            ok: false,
            code: 'conflict',
            message: '冲突',
            details: { conflictFiles: ['mods/a/meta.toml'] },
            suggestions: ['重新加载'],
          },
          409,
        ),
      )
    vi.stubGlobal('fetch', fetchMock)
    const api = new StudioApiClient({ fetch: fetchMock as unknown as typeof fetch })
    const preview = await api.preview('武侠', { operations: [] })
    expect(preview.status).toBe('impact_required')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/studio/mods/%E6%AD%A6%E4%BE%A0/preview')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['X-Map-Studio-Token']).toBe('tok')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(init.body).toBe('{"operations":[]}')
    let caught: unknown
    try {
      await api.apply('武侠', { previewId: 'p' })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ApiClientError)
    expect(caught).toMatchObject({
      name: 'ApiClientError',
      status: 409,
      code: 'conflict',
      message: '冲突',
      details: { conflictFiles: ['mods/a/meta.toml'] },
      suggestions: ['重新加载'],
    })
  })

  it('uses GET without a body, reads the token at request time and hits every endpoint', async () => {
    document.head.innerHTML = '<meta name="map-studio-token" content="fresh">'
    const fetchMock = vi.fn(async (url: string, _init: RequestInit): Promise<Response> => {
      if (url === '/api/studio/bootstrap') {
        return jsonResponse({
          ok: true,
          activeMod: null,
          mods: [],
          session: { apiVersion: 1, port: 1234, boundHost: '127.0.0.1' },
        })
      }
      if (url === '/api/studio/route') return jsonResponse({ ok: true, result: { ok: false, actorId: 'p', atMinutes: 0, from: 'a', target: 'b', fromName: null, targetName: null, reason: 'invalid_origin' } })
      if (url === '/api/studio/ai/pack') return jsonResponse({ ok: true, markdown: '#', suggestedFilename: 'a.md', includedNodeIds: [], includedEdgeIds: [] })
      if (url === '/api/studio/ai/parse') return jsonResponse({ ok: true, summary: null, operations: [], warnings: [] })
      return jsonResponse({ ok: true, workspace: { modName: 'demo' } })
    })
    const api = createStudioApi({ fetch: fetchMock as unknown as typeof fetch, token: 'override' })
    await api.bootstrap()
    await api.getWorkspace('a/b')
    await api.route({ modName: 'demo', from: 'a', target: 'b', atMinutes: 0 })
    await api.aiPack({ modName: 'demo', userText: 'hi', selection: { includeRelatedEdges: true, includeDiagnostics: false } })
    await api.aiParse({ text: '{}' })
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/studio/bootstrap')
    expect(fetchMock.mock.calls[0]![1].method).toBe('GET')
    expect(fetchMock.mock.calls[0]![1].body).toBeUndefined()
    expect((fetchMock.mock.calls[0]![1].headers as Record<string, string>)['X-Map-Studio-Token']).toBe('override')
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/studio/mods/a%2Fb')
    expect(fetchMock.mock.calls[2]![0]).toBe('/api/studio/route')
    expect(fetchMock.mock.calls[3]![0]).toBe('/api/studio/ai/pack')
    expect(fetchMock.mock.calls[4]![0]).toBe('/api/studio/ai/parse')
  })

  it('reads the default token meta at request time rather than at construction', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit): Promise<Response> =>
        jsonResponse({ ok: true, workspace: { modName: 'demo' } }),
    )
    const api = new StudioApiClient({ fetch: fetchMock as unknown as typeof fetch })
    document.head.innerHTML = '<meta name="map-studio-token" content="late">'
    await api.getWorkspace('demo')
    expect((fetchMock.mock.calls[0]![1]?.headers as Record<string, string>)['X-Map-Studio-Token']).toBe('late')
  })

  it('throws ApiClientError with status 0 on timeout', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(() => {}))
    const api = new StudioApiClient({ fetch: fetchMock as unknown as typeof fetch, timeoutMs: 50 })
    const pending = api.bootstrap()
    const assertion = expect(pending).rejects.toMatchObject({
      status: 0,
      code: 'internal_error',
      message: '请求超时',
    })
    await vi.advanceTimersByTimeAsync(50)
    await assertion
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('maps malformed JSON and network failures to readable API errors', async () => {
    const badJson = vi.fn(async () => new Response('not json', { status: 502 }))
    const api = new StudioApiClient({ fetch: badJson as unknown as typeof fetch })
    await expect(api.bootstrap()).rejects.toMatchObject({ status: 502, code: 'internal_error' })
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    const offlineApi = new StudioApiClient({ fetch: offline as unknown as typeof fetch })
    await expect(offlineApi.bootstrap()).rejects.toBeInstanceOf(ApiClientError)
  })

  it('fetches layout background blobs with encoded URL, token header and binary bytes', async () => {
    const bytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0xff, 0x80, 0x00, 0xfe])
    const fetchMock = vi.fn(async () => {
      return new Response(new Blob([bytes], { type: 'image/webp' }), {
        status: 200,
        headers: { 'Content-Type': 'image/webp' },
      })
    })
    const api = new StudioApiClient({
      fetch: fetchMock as unknown as typeof fetch,
      token: 'layout-token',
    })
    const blob = await api.getLayoutBackground('武侠', 'world layout/&?')
    expect(blob).toBeInstanceOf(Blob)
    expect(blob?.type).toBe('image/webp')
    expect(Array.from(new Uint8Array(await blob!.arrayBuffer()))).toEqual(Array.from(bytes))
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(
      '/api/studio/mods/%E6%AD%A6%E4%BE%A0/layout-background?layoutId=world%20layout%2F%26%3F',
    )
    expect(init.method).toBe('GET')
    expect(init.body).toBeUndefined()
    expect((init.headers as Record<string, string>)['X-Map-Studio-Token']).toBe('layout-token')
  })

  it('returns null for a 404 layout background and throws ApiClientError for other failures', async () => {
    const notFoundFetch = vi.fn(async () =>
      jsonResponse({ ok: false, code: 'not_found', message: '未找到布局底图' }, 404),
    )
    const notFoundApi = new StudioApiClient({ fetch: notFoundFetch as unknown as typeof fetch })
    await expect(notFoundApi.getLayoutBackground('demo', 'missing')).resolves.toBeNull()

    const serverErrorFetch = vi.fn(async () =>
      jsonResponse(
        {
          ok: false,
          code: 'internal_error',
          message: '服务内部错误',
          suggestions: ['稍后重试'],
        },
        500,
      ),
    )
    const serverErrorApi = new StudioApiClient({
      fetch: serverErrorFetch as unknown as typeof fetch,
    })
    let caught: unknown
    try {
      await serverErrorApi.getLayoutBackground('demo', 'world')
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ApiClientError)
    expect(caught).toMatchObject({
      name: 'ApiClientError',
      status: 500,
      code: 'internal_error',
      message: '服务内部错误',
      suggestions: ['稍后重试'],
    })

    const forbiddenFetch = vi.fn(async () => new Response('nope', { status: 403 }))
    const forbiddenApi = new StudioApiClient({
      fetch: forbiddenFetch as unknown as typeof fetch,
    })
    await expect(forbiddenApi.getLayoutBackground('demo', 'world')).rejects.toMatchObject({
      status: 403,
      code: 'internal_error',
    })
  })

  it('times out layout background requests', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(() => {}))
    const api = new StudioApiClient({
      fetch: fetchMock as unknown as typeof fetch,
      timeoutMs: 50,
    })
    const pending = api.getLayoutBackground('demo', 'world')
    const assertion = expect(pending).rejects.toMatchObject({
      status: 0,
      code: 'internal_error',
      message: '请求超时',
    })
    await vi.advanceTimersByTimeAsync(50)
    await assertion
  })
})
