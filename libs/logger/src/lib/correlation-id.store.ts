import { AsyncLocalStorage } from 'node:async_hooks';

export interface CorrelationContext {
  requestId: string;
}

export const correlationIdStore = new AsyncLocalStorage<CorrelationContext>();

export function getCurrentRequestId(): string | undefined {
  return correlationIdStore.getStore()?.requestId;
}
