import { Module } from '@nestjs/common';
import { AuthModule } from '../../common/auth/auth.module';
import { ClockModule } from '../../common/clock/clock.module';
import { CosClientPort, CosSdkClient } from './cos.client';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { StorageSettingsService } from './storage-settings.service';

@Module({
  imports: [AuthModule, ClockModule],
  controllers: [StorageController],
  providers: [
    StorageSettingsService,
    StorageService,
    { provide: CosClientPort, useClass: CosSdkClient },
  ],
  exports: [StorageService, StorageSettingsService, CosClientPort],
})
export class StorageModule {}
