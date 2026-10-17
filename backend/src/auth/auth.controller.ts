import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { JwtGuard } from './jwt.guard';
import { LoginDto, RefreshDto, RegisterDto, VerifyOtpDto } from './dto/auth.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Post('verify-otp')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  verify(@Body() dto: VerifyOtpDto) {
    return this.auth.verifyOtp(dto);
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @Post('logout')
  @HttpCode(204)
  logout(@Req() req: any) {
    return this.auth.logout(req.user.sid);
  }

  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @Get('me')
  me(@Req() req: any) {
    return { id: req.user.sub, role: req.user.role };
  }

  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @Get('sessions')
  sessions(@Req() req: any) {
    return this.auth.listSessions(req.user.sub);
  }

  @ApiBearerAuth()
  @UseGuards(JwtGuard)
  @Delete('sessions/:id')
  @HttpCode(204)
  revoke(@Req() req: any, @Param('id') id: string) {
    return this.auth.revokeSession(req.user.sub, id);
  }
}
