import { Controller, Get, Query } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
    IsEnum,
    IsIn,
    IsInt,
    IsOptional,
    IsString,
    IsUUID,
    Max,
    MaxLength,
    Min,
} from 'class-validator';
import { ContentAccessType, ContentType } from "../content/entity/content-entity"
import { ContentSearchService } from './content.search.service';
import { Public } from '../common/decorator/public-decoretor';

export class SearchContentDto {
    @IsOptional() @IsString() @MaxLength(100)
    q?: string;

    @IsOptional() @IsEnum(ContentType)
    type?: ContentType;

    @IsOptional() @IsEnum(ContentAccessType)
    accessType?: ContentAccessType;

    @IsOptional() @Type(() => Number) @IsInt() @Min(1888) @Max(2100)
    year?: number;

    @IsOptional() @IsUUID()
    organizationId?: string;

    @IsOptional() @IsIn(['relevance', 'newest', 'year'])
    sort?: 'relevance' | 'newest' | 'year';

    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500)
    page?: number;

    @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
    size?: number;
}

export class SuggestDto {
    @IsString() @MaxLength(50)
    q!: string;
}

@Controller('search/content')
@Public()
export class SearchController {
    constructor(private readonly contentSearch: ContentSearchService) { }

    @Get()
    search(@Query() dto: SearchContentDto) {
        return this.contentSearch.search({ ...dto, maxMaturity: this.maxMaturity() });
    }

    @Get('suggest')
    suggest(@Query() dto: SuggestDto) {
        return this.contentSearch.suggest(dto.q, this.maxMaturity());
    }

    /**
     * TODO: return the ACTIVE PROFILE's maturity_level from your auth context
     * (e.g. req.user / selected profile). Never accept this from the client,
     * or kids' profiles can be bypassed with ?maxMaturity=5.
     */
    private maxMaturity(): number {
        return 5;
    }
}