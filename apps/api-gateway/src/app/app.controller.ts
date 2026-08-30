import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service';

/**
 * The only routes the gateway serves itself. Everything else is proxied — see
 * `routes.ts` for the routing table.
 */
@ApiTags('gateway')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health')
  @ApiOperation({
    summary: 'Gateway liveness plus the reachability of every routed service.',
  })
  getHealth() {
    return this.appService.getHealth();
  }
}
