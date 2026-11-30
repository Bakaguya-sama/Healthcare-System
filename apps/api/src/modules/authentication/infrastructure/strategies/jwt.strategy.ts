import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { PassportStrategy } from '@nestjs/passport';
import { Model } from 'mongoose';
import { ExtractJwt, Strategy } from 'passport-jwt';
import {
  User,
  UserDocument,
} from '../../../users/domain/entities/users/user.schema';
import { AccountStatus } from '../../../../core/domain/user.enums';
import { mayReceiveFullAccess } from '../../domain/policies/account-access.policy';

export interface JwtPayload {
  id?: string;
  sub: string;
  email?: string;
  role: string;
  adminRole?: string;
  sid?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    config: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload): Promise<JwtPayload> {
    const user = await this.userModel
      .findOne({
        _id: payload.sub,
        accountStatus: AccountStatus.ACTIVE,
      })
      .select(
        '_id accountStatus role adminProfile.adminRole doctorProfile.verificationStatus',
      )
      .lean();

    if (
      !user ||
      !mayReceiveFullAccess({
        accountStatus: user.accountStatus,
        role: user.role,
        doctorVerificationStatus: user.doctorProfile?.verificationStatus,
      })
    ) {
      throw new UnauthorizedException(
        'Your account is banned or does not exist.',
      );
    }

    return {
      id: payload.sub,
      sub: payload.sub,
      sid: payload.sid,
      email: payload.email,
      role: payload.role,
      adminRole:
        user.role === 'admin' ? user.adminProfile?.adminRole : undefined,
    };
  }
}
