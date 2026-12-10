import { Module } from '@nestjs/common';
import { AuthModule } from '../../common/auth/auth.module';
import { ClockModule } from '../../common/clock/clock.module';
import { SettingsModule } from '../settings/settings.module';
import { SmsModule } from '../sms/sms.module';
import { AddressesController } from './addresses.controller';
import { AddressesService } from './addresses.service';
import { AuthController } from './auth.controller';
import { InviteQrController } from './invite-qr.controller';
import { InviterController } from './inviter.controller';
import { KycController } from './kyc.controller';
import { KycService } from './kyc.service';
import { PreviewAuthEnabledGuard } from './preview-auth.guard';
import { ProfileController } from './profile.controller';
import { UsersService } from './users.service';
import { WechatMiniClient } from './wechat-mini.client';

@Module({
  imports: [AuthModule, ClockModule, SettingsModule, SmsModule],
  controllers: [
    AuthController,
    InviterController,
    InviteQrController,
    ProfileController,
    KycController,
    AddressesController,
  ],
  providers: [
    UsersService,
    KycService,
    AddressesService,
    WechatMiniClient,
    PreviewAuthEnabledGuard,
  ],
  exports: [UsersService, KycService, WechatMiniClient],
})
export class UsersModule {}
