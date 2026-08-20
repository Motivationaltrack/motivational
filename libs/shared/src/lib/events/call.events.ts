export const CALL_TRIGGER_ROUTING_KEY = 'call.trigger';
export const CALL_STARTED_ROUTING_KEY = 'call.started';
export const CALL_COMPLETED_ROUTING_KEY = 'call.completed';
export const CALL_FAILED_ROUTING_KEY = 'call.failed';

/** Published by call-engine once its eligibility gate (docs/ARCHITECTURE_AUDIT.md §4) passes. */
export interface CallTriggerEvent {
  userId: string;
  habitId: string;
  priority: number;
  phone: string;
  callWindowStart: string;
  callWindowEnd: string;
  maxCallsPerDay: number;
}

export interface CallResultEvent {
  userId: string;
  habitId: string;
  callLogId: string;
  providerCallId: string;
}
