import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import { AvatarStorage } from './avatar-storage.js';
import { AvatarsService } from './avatars.service.js';
import { createAvatarStorage } from './cloudinary-avatar-storage.js';
import { ProfilesController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';

@Module({
  controllers: [ProfilesController],
  providers: [
    ProfilesService,
    AvatarsService,
    {
      provide: AvatarStorage,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createAvatarStorage((key) => config.get(key, { infer: true })),
    },
  ],
  exports: [ProfilesService],
})
export class ProfilesModule {}
