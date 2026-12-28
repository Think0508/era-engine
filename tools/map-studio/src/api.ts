import type {
  AiPackRequest,
  AiPackResponse,
  AiParseRequest,
  AiParseResponse,
  ApiErrorCode,
  ApiErrorResponse,
  ApplyRequest,
  ApplyResponse,
  BootstrapResponse,
  JsonValue,
  ModWorkspaceResponse,
  PreviewRequest,
  PreviewResponse,
  RouteRequestDto,
  RouteResponseDto,
} from './types'

const DEFAULT_TIMEOUT_MS = 30_000

export class ApiClientError extends Error {
  readonly status: number
  readonly code: ApiErrorCode
  readonly details?: JsonValue
  readonly suggestions?: string[]

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: JsonValue,
    suggestions?: string[],
  ) {
    super(message)
    this.name = 'ApiClientError'
    this.status = status
    this.code = code
    this.details = details
    this.suggestions = suggestions
  }
}

export function readStudioToken(doc?: Document): string {
  const target = doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!target) return ''
  const meta = target.querySelector('meta[name="map-studio-token"]')
  return meta?.getAttribute('content') ?? ''
}

export interface StudioApiClientOptions {
  token?: string
  fetch?: typeof fetch
  timeoutMs?: number
}

function isErrorCode(value: unknown): value is ApiErrorCode {
  return (
    value === 'bad_request' ||
    value === 'forbidden' ||
    value === 'not_found' ||
    value === 'conflict' ||
    value === 'payload_too_large' ||
    value === 'invalid_operations' ||
    value === 'invalid_ai_format' ||
    value === 'validation_failed' ||
    value === 'preview_unavailable' ||
    value === 'internal_error'
  )
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter((item): item is string => typeof item === 'string')
}

async function readJsonRecord(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await response.json()
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Non-JSON bodies fall through to a generic error.
  }
  return null
}

function responseError(response: Response, data: Record<string, unknown> | null): ApiClientError {
  if (data === null) {
    return new ApiClientError(
      response.status,
      'internal_error',
      response.ok ? '服务器返回了无效的响应' : '请求失败',
    )
  }
  const errorBody = data as Partial<ApiErrorResponse>
  const code = isErrorCode(errorBody.code) ? errorBody.code : 'internal_error'
  const message = typeof errorBody.message === 'string' && errorBody.message ? errorBody.message : '请求失败'
  const suggestions = asStringArray(errorBody.suggestions)
  return new ApiClientError(response.status, code, message, errorBody.details, suggestions)
}

export class StudioApiClient {
  private readonly tokenOption: string | undefined
  private readonly fetchImpl: typeof fetch | undefined
  private readonly timeoutMs: number

  constructor(options: StudioApiClientOptions = {}) {
    this.tokenOption = options.token
    this.fetchImpl = options.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  bootstrap(): Promise<BootstrapResponse> {
    return this.request<BootstrapResponse>('GET', '/api/studio/bootstrap')
  }

  getWorkspace(modName: string): Promise<ModWorkspaceResponse> {
    return this.request<ModWorkspaceResponse>('GET', `/api/studio/mods/${encodeURIComponent(modName)}`)
  }

  preview(modName: string, request: PreviewRequest): Promise<PreviewResponse> {
    return this.request<PreviewResponse>(
      'POST',
      `/api/studio/mods/${encodeURIComponent(modName)}/preview`,
      request,
    )
  }

  apply(modName: string, request: ApplyRequest): Promise<ApplyResponse> {
    return this.request<ApplyResponse>(
      'POST',
      `/api/studio/mods/${encodeURIComponent(modName)}/apply`,
      request,
    )
  }

  route(request: RouteRequestDto): Promise<RouteResponseDto> {
    return this.request<RouteResponseDto>('POST', '/api/studio/route', request)
  }

  aiPack(request: AiPackRequest): Promise<AiPackResponse> {
    return this.request<AiPackResponse>('POST', '/api/studio/ai/pack', request)
  }

  aiParse(request: AiParseRequest): Promise<AiParseResponse> {
    return this.request<AiParseResponse>('POST', '/api/studio/ai/parse', request)
  }

  async getLayoutBackground(modName: string, layoutId: string): Promise<Blob | null> {
    const token = this.tokenOption ?? readStudioToken()
    const url =
      `/api/studio/mods/${encodeURIComponent(modName)}/layout-background`
      + `?layoutId=${encodeURIComponent(layoutId)}`
    const response = await this.fetchWithTimeout(url, {
      method: 'GET',
      headers: { 'X-Map-Studio-Token': token },
    })
    if (response.status === 404) return null
    if (!response.ok) {
      const data = await readJsonRecord(response)
      throw responseError(response, data)
    }
    return await response.blob()
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController()
    init.signal = controller.signal
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort()
        reject(new ApiClientError(0, 'internal_error', '请求超时'))
      }, this.timeoutMs)
    })

    try {
      const fetchPromise = this.fetchImpl
        ? Promise.resolve(this.fetchImpl(url, init))
        : Promise.resolve(globalThis.fetch(url, init))
      return await Promise.race([fetchPromise, timeoutPromise])
    } catch (error) {
      if (error instanceof ApiClientError) throw error
      if (timedOut) throw new ApiClientError(0, 'internal_error', '请求超时')
      throw new ApiClientError(0, 'internal_error', '无法连接到 Map Studio 服务')
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  private async request<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
    const token = this.tokenOption ?? readStudioToken()
    const headers: Record<string, string> = { 'X-Map-Studio-Token': token }
    const init: RequestInit = { method, headers }
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body ?? {})
    }

    const response = await this.fetchWithTimeout(url, init)
    const data = await readJsonRecord(response)

    if (!response.ok || data === null || data.ok !== true) {
      throw responseError(response, data)
    }

    return data as T
  }
}

export function createStudioApi(options?: StudioApiClientOptions): StudioApiClient {
  return new StudioApiClient(options)
}
