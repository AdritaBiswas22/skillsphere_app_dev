import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import {
  NotificationListQueryDto,
  NotificationPageDto,
  NotificationUnreadDto,
  RegisterDeviceDto,
} from './dto/notifications.dto.js';
import { NotificationsService } from './notifications.service.js';

/** The signed-in student's notification centre (see docs/NOTIFICATIONS.md). */
@ApiTags('Notifications')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'My notifications, newest first' })
  @ApiOkResponse({ type: NotificationPageDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: NotificationListQueryDto,
  ): Promise<NotificationPageDto> {
    return this.notifications.list(user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Number of unread notifications (for the badge)' })
  @ApiOkResponse({ type: NotificationUnreadDto })
  unread(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotificationUnreadDto> {
    return this.notifications.unreadCount(user.id);
  }

  @Patch('read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Mark all my notifications as read' })
  @ApiNoContentResponse()
  readAll(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.notifications.markAllRead(user.id);
  }

  @Patch(':notificationId/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Mark one notification as read' })
  @ApiParam({ name: 'notificationId', format: 'uuid' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('notificationId', UuidParamPipe) id: string,
  ): Promise<void> {
    return this.notifications.markRead(user.id, id);
  }

  @Delete(':notificationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete one notification' })
  @ApiParam({ name: 'notificationId', format: 'uuid' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('notificationId', UuidParamPipe) id: string,
  ): Promise<void> {
    return this.notifications.remove(user.id, id);
  }

  @Post('devices')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Register this phone for push notifications',
    description:
      'Call it after sign-in and whenever the Firebase token changes. The phone stops receiving pushes when this login session ends.',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  registerDevice(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: RegisterDeviceDto,
  ): Promise<void> {
    return this.notifications.registerDevice(user.id, user.sessionId, body);
  }
}
