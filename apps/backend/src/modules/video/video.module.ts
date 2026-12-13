import { Module } from '@nestjs/common';
import { SessionsModule } from '../sessions/sessions.module.js';
import { VideoController } from './video.controller.js';
import { VideoService } from './video.service.js';

@Module({
  imports: [SessionsModule],
  controllers: [VideoController],
  providers: [VideoService],
})
export class VideoModule {}
