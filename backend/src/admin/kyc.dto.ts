import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { PageQuery } from '../common/pagination';

export class KycListQuery extends PageQuery {
  @IsOptional() @IsIn(['SUBMITTED', 'UNDER_REVIEW', 'MORE_INFO_REQUESTED', 'APPROVED', 'REJECTED', 'EXPIRED']) status?: string;
}

export class KycDecisionDto {
  @IsIn(['APPROVE', 'REJECT', 'REQUEST_INFO']) decision: 'APPROVE' | 'REJECT' | 'REQUEST_INFO';
  @IsString() @Length(5, 1000) reason: string; // mandatory (FR-KYC-04)
}
