import { ApiProperty } from '@nestjs/swagger';

/** Everything the app needs to enter a video class. */
export class VideoJoinDto {
  @ApiProperty({
    example: 'wss://example.livekit.cloud',
    description: 'Video server to connect to.',
  })
  url!: string;
  @ApiProperty({
    description: 'Entry pass for this student and this class. Keep it private.',
  })
  token!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'UTC. Connect before this time, or ask for a new token.',
  })
  expiresAt!: Date;
}
