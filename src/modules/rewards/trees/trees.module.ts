import { Module } from '@nestjs/common';
import { AuthModule } from '../../../common/auth/auth.module';
import { ClockModule } from '../../../common/clock/clock.module';
import { TreesAdminController } from './trees-admin.controller';
import { TreesAdminService } from './trees-admin.service';
import { TreesService } from './trees.service';

@Module({
  imports: [AuthModule, ClockModule],
  controllers: [TreesAdminController],
  providers: [TreesService, TreesAdminService],
  exports: [TreesService],
})
export class TreesModule {}
