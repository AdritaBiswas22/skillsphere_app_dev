import { Module } from '@nestjs/common';
import { UniversitiesService } from './universities.service.js';

@Module({
  providers: [UniversitiesService],
  exports: [UniversitiesService],
})
export class UniversitiesModule {}
