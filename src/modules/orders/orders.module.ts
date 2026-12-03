import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../../common/auth/auth.module';
import { ClockModule } from '../../common/clock/clock.module';
import { MessagesModule } from '../messages/messages.module';
import { PaymentsModule } from '../payments/payments.module';
import { RewardsModule } from '../rewards/rewards.module';
import { SettingsModule } from '../settings/settings.module';
import { TreesModule } from '../rewards/trees/trees.module';
import { UsersModule } from '../users/users.module';
import { WalletModule } from '../wallet/wallet.module';
import { AdminOrdersController } from './admin-orders.controller';
import { AdminRefundsController } from './admin-refunds.controller';
import { AdminSettlementCompensationsController } from './admin-settlement-compensations.controller';
import { OrderPaymentSettler } from './order-payment.settler';
import { PendingSettlementHook } from './order-paid.hook';
import { OrdersController } from './orders.controller';
import { OrderTimeoutService } from './order-timeout.service';
import { OrdersService } from './orders.service';
import { PaymentSettlementHook } from './payment-settlement.hook';
import { RefundsController } from './refunds.controller';
import { RefundsService } from './refunds.service';
import { SettlementCompensationService } from './settlement-compensation.service';

@Module({
  imports: [
    AuthModule,
    ClockModule,
    MessagesModule,
    WalletModule,
    TreesModule,
    RewardsModule,
    SettingsModule,
    UsersModule,
    forwardRef(() => PaymentsModule),
  ],
  controllers: [
    OrdersController,
    AdminOrdersController,
    RefundsController,
    AdminRefundsController,
    AdminSettlementCompensationsController,
  ],
  providers: [
    OrdersService,
    OrderTimeoutService,
    OrderPaymentSettler,
    PaymentSettlementHook,
    { provide: PendingSettlementHook, useExisting: PaymentSettlementHook },
    RefundsService,
    SettlementCompensationService,
  ],
  exports: [
    OrdersService,
    OrderTimeoutService,
    OrderPaymentSettler,
    PendingSettlementHook,
    RefundsService,
    SettlementCompensationService,
  ],
})
export class OrdersModule {}
