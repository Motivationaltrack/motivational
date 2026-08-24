import { Controller, Get } from '@nestjs/common';
import { RawResponse } from '@org/shared';
import { AppService, HealthReport } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('health')
  @RawResponse()
  getHealth(): Promise<HealthReport> {
    return this.appService.getHealth();
  }
}
