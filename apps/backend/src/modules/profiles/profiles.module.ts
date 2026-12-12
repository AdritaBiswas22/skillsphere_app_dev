import { Module } from '@nestjs/common';
import { AvatarStorage } from './avatar-storage.js';
import { AvatarsService } from './avatars.service.js';
import { ProfilesController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';

@Module({
  controllers: [ProfilesController],
  providers: [ProfilesService, AvatarsService, AvatarStorage],
  exports: [ProfilesService],
})
export class ProfilesModule {}
