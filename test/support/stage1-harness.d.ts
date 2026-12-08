import { MiniProgramTokenService } from '../../src/common/auth/mini-program-token.service';
import type { AppEnv } from '../../src/config/app-env';
import type { LockedRuntimeConfig } from '../../src/config/locked-runtime';
import { AdminUsersService } from '../../src/modules/admin/admin-users.service';
import { CatalogService } from '../../src/modules/catalog/catalog.service';
import { SettingsService } from '../../src/modules/settings/settings.service';
import { AddressesService } from '../../src/modules/users/addresses.service';
import { KycService } from '../../src/modules/users/kyc.service';
import { UsersService } from '../../src/modules/users/users.service';
import { Stage1Db } from './stage1-db';
export declare const UNIT_PRICE_FEN = 100000;
export declare class MutableClock {
    current: Date;
    realCurrent: Date;
    now(): Promise<Date>;
    realNow(): Promise<Date>;
    instant(unixMs: number): Date;
}
export declare class FakeWechat {
    readonly logins: Map<string, {
        openid: string;
        unionid: string | null;
    }>;
    readonly phones: Map<string, string>;
    calls: number;
    exchangeLoginCode(code: string): Promise<{
        openid: string;
        unionid: string | null;
    }>;
    exchangePhoneCode(code: string): Promise<string>;
}
export declare class FakeSmsCodes {
    readonly sent: string[];
    readonly consumed: string[];
    failVerify: boolean;
    sendCode(phone: string): Promise<{
        expiresInSeconds: number;
    }>;
    verifyCode(_phone: string, code: string): Promise<void>;
    consumeCode(phone: string): Promise<void>;
}
export declare function stage1Env(overrides?: Partial<AppEnv>): AppEnv;
export declare function lockedConfig(startupZoneUnitPriceFen: number): LockedRuntimeConfig;
export declare function buildStage1(env?: AppEnv, smsCodes?: FakeSmsCodes): {
    db: Stage1Db;
    clock: MutableClock;
    env: AppEnv;
    tokens: MiniProgramTokenService;
    wechat: FakeWechat;
    smsCodes: FakeSmsCodes;
    users: UsersService;
    kyc: KycService;
    addresses: AddressesService;
    catalog: CatalogService;
    adminUsers: AdminUsersService;
    settings: SettingsService;
};
