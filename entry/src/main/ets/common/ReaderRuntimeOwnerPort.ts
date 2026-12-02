import type { common } from '@kit.AbilityKit';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import type { BookRequestOptions } from '../app/BookRequestScheduler';

/** Narrow operation-intent runtime port consumed without importing ReadingGatewayRuntime. */
export interface ReaderOperationRuntimePort {
  request(method: string, params?: JsonObject, options?: BookRequestOptions): Promise<ReaderCoreResultEvent>;
  getUIAbilityContext?(): common.UIAbilityContext;
}

/** Narrow runtime port consumed by feature gateways without creating a back-edge to ReaderRuntimeOwner. */
export interface ReaderRuntimeOwnerPort extends ReaderOperationRuntimePort {
  supportsCoreCapability(capability: string): boolean;
  getUIAbilityContext(): common.UIAbilityContext;
}
