import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppLoggerService } from '@org/logger';
import { NotificationTemplateEntity } from '@org/database';
import { NotificationChannel, NotificationType } from '@org/shared';

export interface RenderedTemplate {
  title: string | null;
  body: string;
}

/** `{{name}}` — whitespace tolerated, key restricted to word characters. */
const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

@Injectable()
export class TemplateService {
  /** Templates change rarely and are read on every send; cached per process. */
  private readonly cache = new Map<string, NotificationTemplateEntity | null>();

  constructor(
    @InjectRepository(NotificationTemplateEntity)
    private readonly templates: Repository<NotificationTemplateEntity>,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(TemplateService.name);
  }

  /**
   * Renders the template for a type/channel pair, falling back to the caller's
   * own text when no active template exists.
   *
   * The fallback matters: a missing template row must degrade to sending the
   * engine's message, not to sending nothing. A user who missed a habit should
   * still hear about it even if someone deleted a row in the admin.
   */
  async render(
    type: NotificationType,
    channel: NotificationChannel,
    params: Record<string, string>,
    fallbackBody: string,
    fallbackTitle?: string,
  ): Promise<RenderedTemplate> {
    const template = await this.find(type, channel);

    if (!template) {
      return { title: fallbackTitle ?? null, body: fallbackBody };
    }

    return {
      title: template.title ? this.interpolate(template.title, params) : (fallbackTitle ?? null),
      body: this.interpolate(template.body, params),
    };
  }

  /**
   * Substitutes `{{placeholders}}`.
   *
   * An unknown placeholder is left verbatim rather than replaced with "undefined"
   * — visibly wrong copy is easier to spot and fix than a message that reads as
   * though it rendered correctly.
   */
  private interpolate(text: string, params: Record<string, string>): string {
    return text.replace(PLACEHOLDER, (match, key: string) =>
      key in params ? params[key] : match,
    );
  }

  private async find(
    type: NotificationType,
    channel: NotificationChannel,
  ): Promise<NotificationTemplateEntity | null> {
    const key = `${type}:${channel}`;

    const cached = this.cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const template = await this.templates.findOne({
      where: { type, channel, isActive: true },
    });

    if (!template) {
      this.logger.log('No active template; falling back to the supplied body', {
        type,
        channel,
      });
    }

    this.cache.set(key, template);
    return template;
  }

  /** Drops the cache, for tests and for an admin template edit. */
  clearCache(): void {
    this.cache.clear();
  }
}
