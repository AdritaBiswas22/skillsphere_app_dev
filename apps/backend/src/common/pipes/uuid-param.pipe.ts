import {
  BadRequestException,
  Injectable,
  type PipeTransform,
} from '@nestjs/common';

/** Any RFC 4122 / 9562 UUID (our ids are UUID v7). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validates a UUID route parameter, e.g. `@Param('userId', UuidParamPipe)`.
 * Malformed ids get a 400 before any database query runs.
 */
@Injectable()
export class UuidParamPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (typeof value !== 'string' || !UUID.test(value)) {
      throw new BadRequestException({
        message: 'The id in the URL must be a valid UUID.',
        code: 'INVALID_ID',
      });
    }
    return value.toLowerCase();
  }
}

export { UUID as UUID_PATTERN };
