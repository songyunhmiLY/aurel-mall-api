type Row = Record<string, unknown> & {
    id: bigint;
};
declare class MemoryTable {
    private readonly uniques;
    rows: Row[];
    private nextId;
    constructor(uniques: string[][]);
    findUnique(args: {
        where: Record<string, unknown>;
    }): Row | null;
    findFirst(args?: {
        where?: Record<string, unknown>;
        orderBy?: unknown;
    }): Row | null;
    findMany(args?: {
        where?: Record<string, unknown>;
        orderBy?: unknown;
        skip?: number;
        take?: number;
    }): Row[];
    count(args?: {
        where?: Record<string, unknown>;
    }): number;
    create(args: {
        data: Record<string, unknown>;
    }): Row;
    createMany(args: {
        data: Record<string, unknown>[];
    }): {
        count: number;
    };
    update(args: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
    }): Row;
    updateMany(args: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
    }): {
        count: number;
    };
    delete(args: {
        where: Record<string, unknown>;
    }): Row;
    deleteMany(args: {
        where: Record<string, unknown>;
    }): {
        count: number;
    };
    snapshot(): {
        rows: Row[];
        nextId: bigint;
    };
    restore(snapshot: {
        rows: Row[];
        nextId: bigint;
    }): void;
    private filtered;
    private materialize;
    private assertUnique;
}
export declare class Stage1Db {
    private readonly txScope;
    private readonly userLockTail;
    readonly user: MemoryTable;
    readonly adminSetting: MemoryTable;
    readonly userIdentity: MemoryTable;
    readonly userKyc: MemoryTable;
    readonly userAddress: MemoryTable;
    readonly inviteTreeNode: MemoryTable;
    readonly marketTreeNode: MemoryTable;
    readonly marketTreeOpenSlot: MemoryTable;
    readonly product: MemoryTable;
    readonly productSku: MemoryTable;
    readonly skuStock: MemoryTable;
    readonly productImage: MemoryTable;
    readonly mallCategory: MemoryTable;
    readonly order: MemoryTable;
    readonly orderItem: MemoryTable;
    readonly payment: MemoryTable;
    readonly walletAccount: MemoryTable;
    readonly walletLedgerEntry: MemoryTable;
    readonly walletHold: MemoryTable;
    readonly consumptionTransfer: MemoryTable;
    readonly userPaymentPassword: MemoryTable;
    readonly userBankAccount: MemoryTable;
    readonly withdrawalApplication: MemoryTable;
    readonly withdrawalSettlement: MemoryTable;
    readonly withdrawalDisplaySource: MemoryTable;
    readonly cashLedgerEntry: MemoryTable;
    readonly adminWalletAdjustment: MemoryTable;
    readonly adminUser: MemoryTable;
    readonly orderRefund: MemoryTable;
    readonly settlementCompensation: MemoryTable;
    readonly userMessage: MemoryTable;
    readonly rewardLedgerEntry: MemoryTable;
    readonly startupSubOrder: MemoryTable;
    readonly filing: MemoryTable;
    readonly filingCounter: MemoryTable;
    readonly filingDailyCheck: MemoryTable;
    readonly filingSettlement: MemoryTable;
    readonly marketThresholdRevision: MemoryTable;
    readonly position: MemoryTable;
    readonly userPosition: MemoryTable;
    readonly positionDividendPeriod: MemoryTable;
    readonly positionDividendExclusion: MemoryTable;
    readonly positionDividendRecord: MemoryTable;
    readonly userPasswordCredential: MemoryTable;
    readonly marketTreeOperation: MemoryTable;
    readonly redPacketDailyAccrual: MemoryTable;
    readonly redPacketPoolOverride: MemoryTable;
    readonly redPacketSignup: MemoryTable;
    readonly redPacketPayout: MemoryTable;
    readonly redPacketClaim: MemoryTable;
    readonly cofounderEnrollment: MemoryTable;
    readonly cofounderActivation: MemoryTable;
    readonly cofounderPool: MemoryTable;
    readonly cofounderAccrual: MemoryTable;
    readonly cofounderPayoutBatch: MemoryTable;
    readonly cofounderPayout: MemoryTable;
    readonly cofounderScheduleSlot: MemoryTable;
    readonly studioEnrollment: MemoryTable;
    readonly studioAccrual: MemoryTable;
    readonly opsTeamSeat: MemoryTable;
    readonly opsTeamEnrollment: MemoryTable;
    readonly opsTeamAccrual: MemoryTable;
    readonly banner: MemoryTable;
    readonly article: MemoryTable;
    readonly ticker: MemoryTable;
    readonly cmsImage: MemoryTable;
    $queryRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]>;
    $transaction<T>(fn: (tx: Stage1Db) => Promise<T>): Promise<T>;
    private lockUserRow;
    private acquireUserLock;
    private snapshot;
    private restore;
    private tables;
}
export declare function nonOrderCashRows(db: Stage1Db): Row[];
export {};
