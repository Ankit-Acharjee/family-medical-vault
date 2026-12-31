import {
  Body,
  BadRequestException,
  Controller,
  Get,
  Param,
  Put,
  Post,
  HttpCode,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthBoundaryGuard, cookie, cookieName } from '../auth/auth.http.js';
import { AuthService } from '../auth/auth.service.js';
import { EmergencyQrService } from './emergency-qr.service.js';
import { EmergencyProfileService } from './emergency-profile.service.js';
@Controller('api/patients/:patientId/emergency-profile')
@UseGuards(AuthBoundaryGuard)
export class EmergencyProfileController {
  constructor(
    private readonly auth: AuthService,
    private readonly profiles: EmergencyProfileService,
    private readonly qr: EmergencyQrService,
  ) {}
  private principal(req: Request, fresh = false) {
    return this.auth.principal(
      cookie(req, cookieName(this.auth.config!.secure, 'session')),
      true,
      { fresh },
    );
  }
  @Get() async read(@Req() req: Request, @Param('patientId') p: string) {
    return this.profiles.read(await this.principal(req), p);
  }
  @Put() async save(
    @Req() req: Request,
    @Param('patientId') p: string,
    @Body() body: unknown,
  ) {
    return this.profiles.save(await this.principal(req), p, body);
  }
  @Post('shares/preview') @HttpCode(200) async previewQr(
    @Req() req: Request,
    @Param('patientId') p: string,
    @Body() body: unknown,
  ) {
    return this.qr.preview(await this.principal(req), p, body);
  }
  @Post('shares') @HttpCode(200) async createQr(
    @Req() req: Request,
    @Param('patientId') p: string,
    @Body() body: unknown,
  ) {
    return this.qr.create(await this.principal(req, true), p, body);
  }
  @Get('shares') async listQr(
    @Req() req: Request,
    @Param('patientId') p: string,
  ) {
    return this.qr.list(await this.principal(req), p);
  }
  @Post('shares/:shareId/revoke') @HttpCode(200) async revokeQr(
    @Req() req: Request,
    @Param('patientId') p: string,
    @Param('shareId') id: string,
    @Body() body: unknown,
  ) {
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length
    )
      throw new BadRequestException();
    return this.qr.revoke(await this.principal(req), p, id);
  }
}
