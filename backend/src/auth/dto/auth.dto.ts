import { Equals, IsEmail, IsIn, IsOptional, IsString, Length, Matches, MinLength, ValidateIf } from 'class-validator';

// Admin roles are intentionally absent: admins are created only by a Super Administrator (FR-AUTH-08).
export const PUBLIC_ROLES = ['BUYER_INDIVIDUAL', 'BUYER_BUSINESS', 'AGENT', 'SUPPLIER', 'LOGISTICS'] as const;

export class RegisterDto {
  @ValidateIf((o) => !o.phone)
  @IsEmail()
  email?: string;

  @ValidateIf((o) => !o.email)
  @Matches(/^\+[1-9]\d{7,14}$/, { message: 'phone must be in E.164 format' })
  phone?: string;

  @IsString()
  @MinLength(10)
  password: string;

  @IsIn(PUBLIC_ROLES)
  role: (typeof PUBLIC_ROLES)[number];

  // Registering means accepting the Terms and the Privacy Notice in force; the acceptance is recorded with the account.
  @Equals(true, { message: 'You must accept the Terms and the Privacy Notice to register.' })
  acceptTerms: boolean;

  @IsOptional() @IsString()
  device?: string;
}

export class VerifyOtpDto {
  @IsString() identifier: string; // email or phone
  @Length(6, 6) code: string;
}

export class LoginDto {
  @IsString() identifier: string;
  @IsString() password: string;
  @IsOptional() @IsString() device?: string;
}

export class ForgotPasswordDto {
  @IsString() identifier: string;
}

export class ResetPasswordDto {
  @IsString() identifier: string;
  @Length(6, 6) code: string;
  @IsString() @MinLength(10) newPassword: string;
}

export class MfaTokenDto {
  @IsString() mfaToken: string;
}

export class MfaCodeDto extends MfaTokenDto {
  @Length(6, 6) code: string;
}

export class RefreshDto {
  @IsString() refreshToken: string;
}
