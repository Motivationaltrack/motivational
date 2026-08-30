import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';
import { RawResponse } from '@org/shared';
import { CallsService } from './calls.service';
import { ExotelCallProvider } from './providers/exotel-call.provider';

export class CallStatusWebhookDto {
  @ApiPropertyOptional({ description: "The provider's call identifier." })
  @IsString()
  CallSid!: string;

  @ApiPropertyOptional({ example: 'completed' })
  @IsString()
  Status!: string;

  @ApiPropertyOptional({ example: 42 })
  @IsOptional()
  @IsInt()
  @Min(0)
  DurationSecs?: number;
}

/**
 * Provider status callbacks.
 *
 * Unauthenticated in the usual sense — the provider has no bearer token — so it
 * is protected by a shared secret compared in constant time, and by the fact
 * that an unrecognised call id is ignored rather than creating a row.
 */
@ApiTags('calls')
@Controller('calls')
export class CallsController {
  constructor(
    private readonly calls: CallsService,
    private readonly config: ConfigService,
  ) {}

  @Post('webhook/status')
  @HttpCode(HttpStatus.OK)
  @RawResponse()
  @ApiOperation({
    summary:
      "Provider call-status callback. Requires the shared secret in x-webhook-secret.",
  })
  async status(
    @Body() dto: CallStatusWebhookDto,
    @Headers('x-webhook-secret') secret: string | undefined,
  ): Promise<{ accepted: boolean }> {
    this.assertSecret(secret);

    const accepted = await this.calls.applyStatusUpdate({
      providerCallId: dto.CallSid,
      status: ExotelCallProvider.mapStatus(dto.Status),
      durationSecs: dto.DurationSecs,
      endedAt: new Date(),
    });

    // Always 200: a provider that gets an error will retry, and a status for a
    // call we do not recognise is not something a retry can fix.
    return { accepted };
  }

  /**
   * Constant-time comparison, so response timing cannot be used to recover the
   * secret a character at a time.
   */
  private assertSecret(provided: string | undefined): void {
    const expected = this.config.get<string>('CALL_WEBHOOK_SECRET');

    if (!expected) {
      // Refusing when unconfigured is the safe default: an empty secret would
      // otherwise leave the endpoint open to anyone who found it.
      throw new UnauthorizedException('Webhook secret is not configured');
    }

    if (!provided || provided.length !== expected.length) {
      throw new UnauthorizedException('Invalid webhook secret');
    }

    let mismatch = 0;
    for (let i = 0; i < expected.length; i += 1) {
      mismatch |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
    }

    if (mismatch !== 0) {
      throw new UnauthorizedException('Invalid webhook secret');
    }
  }
}
