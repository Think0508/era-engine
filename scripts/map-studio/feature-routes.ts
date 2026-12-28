import type { StudioRouteRegistrarFactory } from '../../tools/map-studio/shared/contracts'
import { registerRouteRoutes } from './route-service'
import { registerAiRoutes } from './ai-parse'

export const studioFeatureRoutes: readonly StudioRouteRegistrarFactory[] = [
  (registrar, deps) => registerRouteRoutes(registrar, deps),
  (registrar, deps) => registerAiRoutes(registrar, deps),
]
