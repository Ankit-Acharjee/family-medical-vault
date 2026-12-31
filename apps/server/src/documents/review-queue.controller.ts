import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthBoundaryGuard, cookie, cookieName } from '../auth/auth.http.js';
import { AuthService } from '../auth/auth.service.js';
import { ReviewQueueService } from './review-queue.service.js';
@Controller('api/patients/:patientId/review-queue')
@UseGuards(AuthBoundaryGuard)
export class ReviewQueueController {
  constructor(
    private readonly auth: AuthService,
    private readonly queue: ReviewQueueService,
  ) {}
  private principal(req: Request) {
    return this.auth.principal(
      cookie(req, cookieName(this.auth.config!.secure, 'session')),
      true,
    );
  }
  @Get() async read(
    @Req() req: Request,
    @Param('patientId') p: string,
    @Query() query: unknown,
  ) {
    return this.queue.read(await this.principal(req), p, query);
  }
  @Post(':documentId/set-aside') @HttpCode(200) async setAside(
    @Req() req: Request,
    @Param('patientId') p: string,
    @Param('documentId') d: string,
    @Body() body: unknown,
  ) {
    return this.queue.setAside(await this.principal(req), p, d, body);
  }
}
