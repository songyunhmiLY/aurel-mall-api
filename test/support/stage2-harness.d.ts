import { OrderPaymentSettler } from '../../src/modules/orders/order-payment.settler';
import { PendingSettlementHook, type OrderPaidEvent } from '../../src/modules/orders/order-paid.hook';
import { OrdersService } from '../../src/modules/orders/orders.service';
import { SettlementCompensationService } from '../../src/modules/orders/settlement-compensation.service';
import { SettingsService } from '../../src/modules/settings/settings.service';
import type { WechatPayCredentials } from '../../src/modules/payments/wechat-pay-settings.service';
import { WechatPayService } from '../../src/modules/payments/wechat-pay.service';
import { TreesService } from '../../src/modules/rewards/trees/trees.service';
import { WalletService } from '../../src/modules/wallet/wallet.service';
import { Stage1Db } from './stage1-db';
export declare class RecordingHook extends PendingSettlementHook {
    readonly events: OrderPaidEvent[];
    fail: boolean;
    afterOrderPaid(event: OrderPaidEvent): Promise<void>;
}
export declare function buildStage2(unitPriceFen?: number): {
    env: import("../../src/config/app-env").AppEnv;
    wallet: WalletService;
    trees: TreesService;
    hook: RecordingHook;
    settlement: OrderPaymentSettler;
    wechatPay: WechatPayService;
    orders: OrdersService;
    compensations: SettlementCompensationService;
    gateway: {
        createJsapiTransaction: jest.Mock<any, any, any>;
        verifyAndDecrypt: jest.Mock<any, any, any>;
        createDomesticRefund: jest.Mock<any, any, any>;
    };
    paySettings: {
        credentials: WechatPayCredentials | null;
        readCredentials(): Promise<WechatPayCredentials | null>;
        isConfigured(): Promise<boolean>;
    };
    settings: SettingsService;
    db: Stage1Db;
    clock: import("./stage1-harness").MutableClock;
    tokens: import("../../src/common/auth/mini-program-token.service").MiniProgramTokenService;
    wechat: import("./stage1-harness").FakeWechat;
    smsCodes: import("./stage1-harness").FakeSmsCodes;
    users: import("../../src/modules/users/users.service").UsersService;
    kyc: import("../../src/modules/users/kyc.service").KycService;
    addresses: import("../../src/modules/users/addresses.service").AddressesService;
    catalog: import("../../src/modules/catalog/catalog.service").CatalogService;
    adminUsers: import("../../src/modules/admin/admin-users.service").AdminUsersService;
};
export type Stage2 = ReturnType<typeof buildStage2>;
export declare function boot(stage: Stage2): Promise<bigint>;
export declare function credit(stage: Stage2, userId: bigint, walletType: 'points' | 'withdrawable' | 'consumption', amountFen: number): Promise<void>;
export declare function attachInvite(db: Stage1Db, userId: bigint, parentUserId: bigint, now: Date): void;
export declare function graftMarket(db: Stage1Db, userId: bigint, parentUserId: bigint, placedAt: Date): void;
export declare function marketNode(db: Stage1Db, userId: bigint): (Record<string, unknown> & {
    id: bigint;
}) | null;
export declare function parentChain(db: Stage1Db, userId: bigint): bigint[];
export declare function addressOf(stage: Stage2, userId: bigint): Promise<bigint>;
export declare function seedMiniUser(stage: {
    db: Stage1Db;
    clock: {
        current: Date;
    };
    wechat: {
        logins: Map<string, {
            openid: string;
            unionid: string | null;
        }>;
    };
}, subject: string): bigint;
export declare function loginBuyer(stage: Stage2, subject: string, inviterUserId: bigint | null): Promise<bigint>;
export declare function stockOf(db: Stage1Db, skuId: bigint): number;
export declare function debits(db: Stage1Db, userId: bigint, walletType: string): (Record<string, unknown> & {
    id: bigint;
})[];
