"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Stage1Db = void 0;
exports.nonOrderCashRows = nonOrderCashRows;
const node_async_hooks_1 = require("node:async_hooks");
function coded(code) {
    const error = new Error(code);
    error.code = code;
    return error;
}
function same(left, right) {
    if (typeof left === 'bigint' && typeof right === 'bigint') {
        return left === right;
    }
    if (left instanceof Date && right instanceof Date) {
        return left.getTime() === right.getTime();
    }
    return left === right;
}
function isFilter(value) {
    if (value === null || typeof value !== 'object' || value instanceof Date) {
        return false;
    }
    const keys = Object.keys(value);
    if (keys.length === 0) {
        return false;
    }
    return keys.every((key) => ['in', 'notIn', 'contains', 'startsWith', 'gte', 'gt', 'lte', 'lt'].includes(key));
}
function matches(row, where) {
    if (!where) {
        return true;
    }
    for (const [key, expected] of Object.entries(where)) {
        if (key === 'provider_identifier') {
            const compound = expected;
            if (row.provider !== compound.provider || row.identifier !== compound.identifier) {
                return false;
            }
            continue;
        }
        const actual = row[key];
        if (isFilter(expected)) {
            if (expected.in && !expected.in.some((item) => same(actual, item))) {
                return false;
            }
            if (expected.notIn && expected.notIn.some((item) => same(actual, item))) {
                return false;
            }
            if (expected.contains !== undefined &&
                (typeof actual !== 'string' || !actual.includes(expected.contains))) {
                return false;
            }
            if (expected.startsWith !== undefined &&
                (typeof actual !== 'string' || !actual.startsWith(expected.startsWith))) {
                return false;
            }
            if (expected.gte !== undefined && !compareBound(actual, expected.gte, 'gte')) {
                return false;
            }
            if (expected.gt !== undefined && !compareBound(actual, expected.gt, 'gt')) {
                return false;
            }
            if (expected.lte !== undefined && !compareBound(actual, expected.lte, 'lte')) {
                return false;
            }
            if (expected.lt !== undefined && !compareBound(actual, expected.lt, 'lt')) {
                return false;
            }
            continue;
        }
        if (!same(actual, expected)) {
            return false;
        }
    }
    return true;
}
function compareBound(actual, bound, op) {
    if (actual === null || actual === undefined || bound === null || bound === undefined) {
        return false;
    }
    let delta = 0;
    if (actual instanceof Date && bound instanceof Date) {
        delta = actual.getTime() - bound.getTime();
    }
    else if (typeof actual === 'bigint' && typeof bound === 'bigint') {
        delta = actual < bound ? -1 : actual > bound ? 1 : 0;
    }
    else if (typeof actual === 'number' && typeof bound === 'number') {
        delta = actual - bound;
    }
    else if (typeof actual === 'string' && typeof bound === 'string') {
        delta = actual < bound ? -1 : actual > bound ? 1 : 0;
    }
    else {
        return false;
    }
    if (op === 'gte') {
        return delta >= 0;
    }
    if (op === 'gt') {
        return delta > 0;
    }
    if (op === 'lte') {
        return delta <= 0;
    }
    return delta < 0;
}
function cloneRow(row) {
    const copy = { id: row.id };
    for (const [key, value] of Object.entries(row)) {
        copy[key] = value instanceof Date ? new Date(value.getTime()) : value;
    }
    return copy;
}
function compareRows(left, right, orderBy) {
    const orders = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    for (const order of orders) {
        if (!order || typeof order !== 'object') {
            continue;
        }
        for (const [key, direction] of Object.entries(order)) {
            const sign = direction === 'desc' ? -1 : 1;
            const av = left[key];
            const bv = right[key];
            if (same(av, bv)) {
                continue;
            }
            if (av instanceof Date && bv instanceof Date) {
                return (av.getTime() - bv.getTime()) * sign;
            }
            if (typeof av === 'bigint' && typeof bv === 'bigint') {
                return (av < bv ? -1 : 1) * sign;
            }
            if (typeof av === 'number' && typeof bv === 'number') {
                return (av - bv) * sign;
            }
            if (typeof av === 'boolean' && typeof bv === 'boolean') {
                return (Number(av) - Number(bv)) * sign;
            }
            return String(av).localeCompare(String(bv)) * sign;
        }
    }
    return 0;
}
class MemoryTable {
    uniques;
    rows = [];
    nextId = 1n;
    constructor(uniques) {
        this.uniques = uniques;
    }
    findUnique(args) {
        return cloneRowOrNull(this.rows.find((row) => matches(row, args.where)) ?? null);
    }
    findFirst(args) {
        const rows = this.filtered(args?.where, args?.orderBy);
        return cloneRowOrNull(rows[0] ?? null);
    }
    findMany(args) {
        const rows = this.filtered(args?.where, args?.orderBy);
        const skip = args?.skip ?? 0;
        const take = args?.take ?? rows.length;
        return rows.slice(skip, skip + take).map((row) => cloneRow(row));
    }
    count(args) {
        return this.rows.filter((row) => matches(row, args?.where)).length;
    }
    create(args) {
        const row = this.materialize(this.nextId++, args.data);
        this.assertUnique(row, null);
        this.rows.push(row);
        return cloneRow(row);
    }
    createMany(args) {
        for (const data of args.data) {
            this.create({ data });
        }
        return { count: args.data.length };
    }
    update(args) {
        const index = this.rows.findIndex((row) => matches(row, args.where));
        const current = this.rows[index];
        if (index < 0 || !current) {
            throw coded('P2025');
        }
        const next = this.materialize(current.id, { ...current, ...resolvedData(current, args.data) });
        this.assertUnique(next, current.id);
        this.rows[index] = next;
        return cloneRow(next);
    }
    updateMany(args) {
        let count = 0;
        this.rows = this.rows.map((row) => {
            if (!matches(row, args.where)) {
                return row;
            }
            count += 1;
            return this.materialize(row.id, { ...row, ...resolvedData(row, args.data) });
        });
        return { count };
    }
    delete(args) {
        const index = this.rows.findIndex((row) => matches(row, args.where));
        const current = this.rows[index];
        if (index < 0 || !current) {
            throw coded('P2025');
        }
        this.rows.splice(index, 1);
        return cloneRow(current);
    }
    deleteMany(args) {
        const before = this.rows.length;
        this.rows = this.rows.filter((row) => !matches(row, args.where));
        return { count: before - this.rows.length };
    }
    snapshot() {
        return { rows: this.rows.map((row) => cloneRow(row)), nextId: this.nextId };
    }
    restore(snapshot) {
        this.rows = snapshot.rows.map((row) => cloneRow(row));
        this.nextId = snapshot.nextId;
    }
    filtered(where, orderBy) {
        const rows = this.rows.filter((row) => matches(row, where));
        if (!orderBy) {
            return rows;
        }
        return [...rows].sort((left, right) => compareRows(left, right, orderBy));
    }
    materialize(id, data) {
        const row = { id };
        for (const [key, value] of Object.entries(data)) {
            if (key === 'id') {
                continue;
            }
            row[key] = value instanceof Date ? new Date(value.getTime()) : value;
        }
        return row;
    }
    assertUnique(row, exceptId) {
        for (const fields of this.uniques) {
            const key = uniqueKey(row, fields);
            if (key === null) {
                continue;
            }
            const clash = this.rows.find((existing) => existing.id !== exceptId && uniqueKey(existing, fields) === key);
            if (clash) {
                throw coded('P2002');
            }
        }
    }
}
function uniqueKey(row, fields) {
    const parts = [];
    for (const field of fields) {
        const value = row[field];
        if (value === null || value === undefined) {
            return null;
        }
        parts.push(typeof value === 'bigint' ? `b:${value.toString()}` : `s:${String(value)}`);
    }
    return parts.join('|');
}
function definedData(data) {
    const next = {};
    for (const [key, value] of Object.entries(data)) {
        if (value !== undefined) {
            next[key] = value;
        }
    }
    return next;
}
function resolvedData(current, data) {
    const next = definedData(data);
    for (const [key, value] of Object.entries(next)) {
        if (value === null || typeof value !== 'object' || value instanceof Date) {
            continue;
        }
        const op = value;
        if (typeof op.increment === 'number') {
            next[key] = Number(current[key] ?? 0) + op.increment;
        }
        else if (typeof op.decrement === 'number') {
            next[key] = Number(current[key] ?? 0) - op.decrement;
        }
    }
    return next;
}
function cloneRowOrNull(row) {
    return row ? cloneRow(row) : null;
}
class Stage1Db {
    txScope = new node_async_hooks_1.AsyncLocalStorage();
    userLockTail = new Map();
    user = new MemoryTable([['inviteCode'], ['phone']]);
    adminSetting = new MemoryTable([['settingKey']]);
    userIdentity = new MemoryTable([['provider', 'identifier']]);
    userKyc = new MemoryTable([['userId']]);
    userAddress = new MemoryTable([]);
    inviteTreeNode = new MemoryTable([['userId']]);
    marketTreeNode = new MemoryTable([
        ['userId'],
        ['parentUserId', 'slot'],
    ]);
    marketTreeOpenSlot = new MemoryTable([['parentUserId', 'slot']]);
    product = new MemoryTable([]);
    productSku = new MemoryTable([['skuCode']]);
    skuStock = new MemoryTable([['skuId']]);
    productImage = new MemoryTable([]);
    mallCategory = new MemoryTable([]);
    order = new MemoryTable([['orderNo']]);
    orderItem = new MemoryTable([]);
    payment = new MemoryTable([['payNo'], ['channelTradeNo'], ['activeSlot']]);
    walletAccount = new MemoryTable([['userId', 'walletType']]);
    walletLedgerEntry = new MemoryTable([
        ['userId', 'walletType', 'direction', 'bizType', 'bizId'],
    ]);
    walletHold = new MemoryTable([['orderId', 'walletType']]);
    consumptionTransfer = new MemoryTable([]);
    userPaymentPassword = new MemoryTable([['userId']]);
    userBankAccount = new MemoryTable([['userId']]);
    withdrawalApplication = new MemoryTable([]);
    withdrawalSettlement = new MemoryTable([['applicationId']]);
    withdrawalDisplaySource = new MemoryTable([['sourceCode']]);
    cashLedgerEntry = new MemoryTable([]);
    adminWalletAdjustment = new MemoryTable([]);
    adminUser = new MemoryTable([['username']]);
    orderRefund = new MemoryTable([['wechatRefundNo']]);
    settlementCompensation = new MemoryTable([['orderId']]);
    userMessage = new MemoryTable([]);
    rewardLedgerEntry = new MemoryTable([['userId', 'rewardType', 'bizType', 'bizId']]);
    startupSubOrder = new MemoryTable([]);
    filing = new MemoryTable([
        ['filingNo'],
        ['subOrderId'],
        ['sequence'],
        ['userId', 'bizDate'],
    ]);
    filingCounter = new MemoryTable([['slot']]);
    filingDailyCheck = new MemoryTable([['bizDate']]);
    filingSettlement = new MemoryTable([['triggerSequence'], ['beneficiaryFilingId']]);
    marketThresholdRevision = new MemoryTable([['effectiveMonth']]);
    position = new MemoryTable([['code']]);
    userPosition = new MemoryTable([]);
    positionDividendPeriod = new MemoryTable([['performanceMonth']]);
    positionDividendExclusion = new MemoryTable([['periodId', 'userId']]);
    positionDividendRecord = new MemoryTable([['periodId', 'userId', 'positionCode']]);
    userPasswordCredential = new MemoryTable([['userId'], ['account']]);
    marketTreeOperation = new MemoryTable([]);
    redPacketDailyAccrual = new MemoryTable([['bizDate']]);
    redPacketPoolOverride = new MemoryTable([['bizDate']]);
    redPacketSignup = new MemoryTable([['userId', 'bizDate']]);
    redPacketPayout = new MemoryTable([['userId', 'bizDate']]);
    redPacketClaim = new MemoryTable([['userId', 'roundId']]);
    cofounderEnrollment = new MemoryTable([]);
    cofounderActivation = new MemoryTable([['paymentId']]);
    cofounderPool = new MemoryTable([['slot']]);
    cofounderAccrual = new MemoryTable([['orderId']]);
    cofounderPayoutBatch = new MemoryTable([['triggerKey']]);
    cofounderPayout = new MemoryTable([['batchId', 'userId']]);
    cofounderScheduleSlot = new MemoryTable([['slotKey']]);
    studioEnrollment = new MemoryTable([]);
    studioAccrual = new MemoryTable([['orderId', 'userId']]);
    opsTeamSeat = new MemoryTable([['slot']]);
    opsTeamEnrollment = new MemoryTable([['activeSlot']]);
    opsTeamAccrual = new MemoryTable([['orderId']]);
    banner = new MemoryTable([]);
    article = new MemoryTable([]);
    ticker = new MemoryTable([]);
    cmsImage = new MemoryTable([]);
    async $queryRaw(strings, ...values) {
        const sql = strings.join('?');
        if (sql.includes('FROM payments')) {
            const payNo = values[0];
            const row = this.payment.rows.find((item) => item.payNo === payNo);
            if (!row) {
                return [];
            }
            return [
                {
                    id: row.id,
                    orderId: row.orderId ?? null,
                    payNo: row.payNo,
                    channel: row.channel,
                    amountFen: row.amountFen,
                    status: row.status,
                    succeededAt: row.succeededAt ?? null,
                    purpose: row.purpose ?? 'order',
                    userId: row.userId ?? null,
                },
            ];
        }
        if (sql.includes('FROM orders')) {
            const id = values[0];
            const row = this.order.rows.find((item) => item.id === id);
            if (!row) {
                return [];
            }
            return [{ id: row.id, status: row.status }];
        }
        if (sql.includes('FROM users') && sql.includes('FOR UPDATE')) {
            return this.lockUserRow(values[0]);
        }
        return [];
    }
    async $transaction(fn) {
        const scope = {
            snapshot: this.snapshot(),
            releases: [],
            held: new Set(),
        };
        try {
            return await this.txScope.run(scope, () => fn(this));
        }
        catch (error) {
            this.restore(scope.snapshot);
            throw error;
        }
        finally {
            for (const release of scope.releases) {
                release();
            }
        }
    }
    async lockUserRow(userId) {
        const key = typeof userId === 'bigint' ? userId.toString() : String(userId);
        const scope = this.txScope.getStore();
        if (!scope?.held.has(key)) {
            const release = await this.acquireUserLock(key);
            const current = this.txScope.getStore();
            if (!current) {
                release();
            }
            else {
                if (current.held.size === 0) {
                    current.snapshot = this.snapshot();
                }
                current.held.add(key);
                current.releases.push(release);
            }
        }
        const row = this.user.rows.find((item) => item.id === userId);
        return row ? [{ id: row.id }] : [];
    }
    acquireUserLock(key) {
        const previous = this.userLockTail.get(key) ?? Promise.resolve();
        let release;
        const gate = new Promise((resolve) => {
            release = resolve;
        });
        this.userLockTail.set(key, previous.then(() => gate, () => gate));
        return previous.then(() => release, () => release);
    }
    snapshot() {
        const tables = this.tables();
        return new Map(tables.map((table) => [table, table.snapshot()]));
    }
    restore(snapshot) {
        for (const [table, state] of snapshot) {
            table.restore(state);
        }
    }
    tables() {
        return [
            this.user,
            this.adminSetting,
            this.userIdentity,
            this.userKyc,
            this.userAddress,
            this.inviteTreeNode,
            this.marketTreeNode,
            this.marketTreeOpenSlot,
            this.product,
            this.productSku,
            this.skuStock,
            this.productImage,
            this.mallCategory,
            this.order,
            this.orderItem,
            this.payment,
            this.walletAccount,
            this.walletLedgerEntry,
            this.walletHold,
            this.consumptionTransfer,
            this.userPaymentPassword,
            this.userBankAccount,
            this.withdrawalApplication,
            this.withdrawalSettlement,
            this.withdrawalDisplaySource,
            this.cashLedgerEntry,
            this.adminWalletAdjustment,
            this.adminUser,
            this.orderRefund,
            this.settlementCompensation,
            this.rewardLedgerEntry,
            this.startupSubOrder,
            this.filing,
            this.filingCounter,
            this.filingDailyCheck,
            this.filingSettlement,
            this.marketThresholdRevision,
            this.position,
            this.userPosition,
            this.positionDividendPeriod,
            this.positionDividendExclusion,
            this.positionDividendRecord,
            this.userPasswordCredential,
            this.marketTreeOperation,
            this.redPacketDailyAccrual,
            this.redPacketPoolOverride,
            this.redPacketSignup,
            this.redPacketPayout,
            this.redPacketClaim,
            this.cofounderEnrollment,
            this.cofounderActivation,
            this.cofounderPool,
            this.cofounderAccrual,
            this.cofounderPayoutBatch,
            this.cofounderPayout,
            this.cofounderScheduleSlot,
            this.studioEnrollment,
            this.studioAccrual,
            this.opsTeamSeat,
            this.opsTeamEnrollment,
            this.opsTeamAccrual,
            this.banner,
            this.article,
            this.ticker,
            this.cmsImage,
        ];
    }
}
exports.Stage1Db = Stage1Db;
function nonOrderCashRows(db) {
    return db.cashLedgerEntry.rows.filter((row) => row.bizType !== 'order_wechat');
}
//# sourceMappingURL=stage1-db.js.map