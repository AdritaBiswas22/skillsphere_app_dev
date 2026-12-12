import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  DevicePlatform,
  NotificationType,
} from '../../../generated/prisma/client.js';

export class NotificationListQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
}

/** `POST /notifications/devices`: this phone may receive push notifications. */
export class RegisterDeviceDto {
  @ApiProperty({
    maxLength: 512,
    description:
      'Where Firebase Cloud Messaging reaches this phone (its Firebase installation ID).',
  })
  @IsString()
  @MaxLength(512)
  @Matches(/^[\w:.~%+/=-]{20,}$/, {
    message: 'token must be a Firebase installation ID',
  })
  token!: string;

  @ApiProperty({ enum: DevicePlatform })
  @IsEnum(DevicePlatform, { message: 'platform must be ANDROID or IOS' })
  platform!: DevicePlatform;
}

// ─────────────────────────────── Responses ───────────────────────────────

export class NotificationDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: NotificationType }) type!: NotificationType;
  @ApiProperty({ example: 'New learning request' }) title!: string;
  @ApiProperty({ example: 'Sara L. wants to learn Python from you.' })
  body!: string;
  @ApiProperty({
    format: 'uuid',
    description:
      'What to open: the learning request (LEARNING_REQUEST_*), the session (SESSION_*) or the conversation (CHAT_MESSAGE).',
  })
  entityId!: string;
  @ApiProperty() isRead!: boolean;
  @ApiProperty() createdAt!: Date;
}

export class NotificationPageDto {
  @ApiProperty({ type: [NotificationDto] }) items!: NotificationDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class NotificationUnreadDto {
  @ApiProperty({ example: 3 }) unread!: number;
}
