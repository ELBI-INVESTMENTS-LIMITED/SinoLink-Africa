import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AppError } from '../common/app-error';
import { KycService } from './kyc.service';

// Approval gate (BRL-02, FR-KYC-05): put after JwtGuard on routes providers may use only once verified,
// such as receiving requests, publishing listings and submitting quotations.
@Injectable()
export class KycApprovedGuard implements CanActivate {
  constructor(private kyc: KycService) {}

  async canActivate(ctx: ExecutionContext) {
    const userId = ctx.switchToHttp().getRequest().user?.sub;
    if (!userId || !(await this.kyc.isApproved(userId)))
      throw new AppError('KYC_REQUIRED', 'Your account must be verified before you can do this.', 403);
    return true;
  }
}
