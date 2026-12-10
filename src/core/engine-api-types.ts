// engine API 的纯类型契约（owner: core）。
// 消费方：类型导入 `EngineApi` + `ctx.api.bind<EngineApi>('engine')`。
// 嵌套属性会拼成点号方法名（engine.bindings.get → 'bindings.get'）。

export interface EngineApi {
  getEntity(type: string, id: string): Promise<any>
  bindings: {
    get(entityId: string, key: string): Promise<any>
    set(entityId: string, key: string, value: any): Promise<void>
  }
  premises: {
    register(id: string, handler: any, opts?: { intentional?: boolean }): Promise<void>
    evaluate(premises: string[], ctx: any): Promise<boolean>
    getRegisteredIds(): Promise<string[]>
  }
  saveGame(slot: string, label?: string): Promise<void>
  loadGame(slot: string): Promise<any>
  enterMode(mode: string): Promise<void>
  exitMode(): Promise<void>
  getSaveSlots(modId?: string): Promise<any[]>
  getSaveHead(slotId: string): Promise<any>
  exportSave(slotId: string): Promise<string | null>
  importSave(json: string): Promise<string>
  getSaveMemory(modId?: string): Promise<any>
  setSaveMemory(mem: any, modId?: string): Promise<void>
  uiText: {
    get(key: string): Promise<string>
  }
  deleteSave(slotId: string): Promise<void>
}
