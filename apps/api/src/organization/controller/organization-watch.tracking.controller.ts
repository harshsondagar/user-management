import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { WatchTrackingService } from '../service/organization-watchtracking.service';
import { JwtGuard } from '../../auth/gurads/jwt.guard';
import type { Request } from 'express';
import { IsNumber, IsString } from 'class-validator';
import { currentUser } from '../../common/decorator/currentUser-decorator';
import { User } from '../../user/entity/user-entity';

class RecordProgressDto {
    @IsString()
    contentId!: string;
    @IsNumber()
    deltaSeconds!: number;
}

@Controller('watch')
export class WatchTrackingController {
    constructor(private readonly watchTrackingService: WatchTrackingService) { }

    @Post('progress')
    @UseGuards(JwtGuard)
    async recordProgress(@Req() req: Request, @currentUser() user: User, @Body() dto: RecordProgressDto) {
        const userId = user.id!

        if (dto.deltaSeconds <= 0 || dto.deltaSeconds > 300) {
            return { recorded: false, reason: 'deltaSeconds out of expected range' };
        }

        await this.watchTrackingService.recordProgress(userId!, dto.contentId, dto.deltaSeconds);
        return { recorded: true };
    }
}