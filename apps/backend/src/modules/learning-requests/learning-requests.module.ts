import { Module } from '@nestjs/common';
import { LearningRequestsController } from './learning-requests.controller.js';
import { LearningRequestsService } from './learning-requests.service.js';

@Module({
  controllers: [LearningRequestsController],
  providers: [LearningRequestsService],
})
export class LearningRequestsModule {}
