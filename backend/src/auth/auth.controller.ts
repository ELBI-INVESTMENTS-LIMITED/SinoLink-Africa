import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { JwtGuard } from './jwt.guard';
import {
  ForgotPasswordDto, LoginDto, MfaCodeDto, MfaTokenDto, RefreshDto, RegisterDto, ResetPasswordDto, VerifyOtpDto,
} from './dto/auth.dto';

// Sign-in style endpoints have their own, much lower budget than the rest of the API. THROTTLE_AUTH_MULTIPLIER scales
// them for automated test runs (CI sets it high); production leaves it at 1.
const perMinute = (n: number) => n * Math.max(1, Number(process.env.THROTTLE_AUTH_MULTIPLIER ?? 1));

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Post('register')
  @Throttle({ default: { limit: perMinute(10), ttl: 60_000 } })
  register(@Body() dto: RegisterDto, @Req() req: any) {
    return this.auth.register(dto, req.ip);
  }

  @Post('verify-otp')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute(10), ttl: 60_000 } })
  verify(@Body() dto: VerifyOtpDto) {
    return this.auth.verifyOtp(dto);
  }

  @Post('resend-otp')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute(5), ttl: 60_000 } })
  resend(@Body() dto: ForgotPasswordDto) {
    return this.auth.resendVerification(dto);
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute(20), ttl: 60_000 } })
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute(5), ttl: 60_000 } })
  forgot(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgotPassword(dto);
  }

  @Post('reset-password')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute(10), ttl: 60_000 } })
  reset(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  // Administrator MFA (FR-AUTH-07): the mfaToken comes from /auth/login and lives five minutes.
  @Post('mfa/setup')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute(10), ttl: 60_000 } })
  mfaSetup(@Body() dto: MfaTokenDto) {
    return this.auth.mfaSetup(dto.mfaToken);
  }

  @Post('mfa/enable')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute(10), ttl: 60_000 } })
  mfaEnable(@Body() dto: MfaCodeDto) {
    return this.auth.mfaEnable(dto.mfaToken, dto.code);
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: perMinute(10), ttl: 60_000 } })
  mfaVerify(@Body() dto: MfaCodeDto) {
    return this.auth.mfaVerify(dto.mfaToken, dto.code);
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
    return this.auth.me(req.user.sub, req.user.sid);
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
