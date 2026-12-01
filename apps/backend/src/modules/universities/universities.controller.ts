import { Controller, Get } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import {
  type UniversityListItem,
  UniversitiesService,
} from './universities.service.js';

export class UniversityDto implements UniversityListItem {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'Northbridge University' }) name!: string;
  @ApiProperty({ example: 'NBU', nullable: true, type: String })
  shortName!: string | null;
  @ApiProperty({ example: 'GB', description: 'ISO 3166-1 alpha-2' })
  country!: string;
}

@ApiTags('Universities')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@Controller('universities')
export class UniversitiesController {
  constructor(private readonly universities: UniversitiesService) {}

  @Get()
  @ApiOperation({
    summary: 'List participating universities',
    description:
      'Active universities, sorted by name. Used for the discovery filter. Email domains are not included.',
  })
  @ApiOkResponse({ type: [UniversityDto] })
  list(): Promise<UniversityDto[]> {
    return this.universities.listActive();
  }
}
