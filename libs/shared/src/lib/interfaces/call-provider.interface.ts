import { CallStatus } from '../enums';

export interface PlaceCallParams {
  userId: string;
  habitId: string;
  phone: string;
  /** Optional TTS/IVR script text; providers that don't support this may ignore it. */
  script?: string;
}

export interface PlaceCallResult {
  /** Provider-side call identifier (e.g. Exotel `Call.Sid`), stored as `call_logs.call_sid`. */
  providerCallId: string;
  status: CallStatus;
}

export interface CallStatusUpdate {
  providerCallId: string;
  status: CallStatus;
  durationSecs?: number;
  answeredAt?: Date;
  endedAt?: Date;
}

/**
 * Abstraction over the automated-call vendor. Business logic (consent, limits,
 * call window, priority) must never depend on a concrete provider — only on this
 * interface. See docs/ARCHITECTURE_AUDIT.md §4 for the ownership decision
 * (call-engine owns the accountability decision; providers only execute it).
 */
export interface CallProvider {
  readonly providerName: string;
  placeCall(params: PlaceCallParams): Promise<PlaceCallResult>;
}

/**
 * DI token for the active call provider.
 *
 * Business logic depends on this, never on a concrete vendor class, so which
 * provider is in use — real telephony or the local mock — is decided in one
 * factory from the available credentials.
 */
export const CALL_PROVIDER = Symbol('CALL_PROVIDER');
