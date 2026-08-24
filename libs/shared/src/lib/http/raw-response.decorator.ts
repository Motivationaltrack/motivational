import { SetMetadata } from '@nestjs/common';

export const RAW_RESPONSE_KEY = 'rawResponse';

/**
 * Opts a handler out of the standard `ApiSuccessResponse` envelope — for health
 * checks, webhooks, and anything else that must return an unwrapped body.
 */
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);
