"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const simulation_service_1 = require("../src/modules/simulation/simulation.service");
const stage1_db_1 = require("./support/stage1-db");
const stage1_harness_1 = require("./support/stage1-harness");
class FakeClock {
    override = null;
    async readOverride() {
        const now = this.override ?? new Date('2026-11-14T04:00:00.000Z');
        return {
            allowed: true,
            source: this.override ? 'override' : 'real',
            now: now.toISOString(),
            override: this.override ? this.override.toISOString() : null,
        };
    }
    async setOverride(iso) {
        this.override = new Date(iso);
        return this.readOverride();
    }
    async clearOverride() {
        this.override = null;
    }
    async now() {
        return this.override ?? new Date('2026-11-14T04:00:00.000Z');
    }
    instant(unixMs) {
        return new Date(unixMs);
    }
}
class MemoryStore {
    events = [];
    async append(event) {
        this.events.push(event);
    }
    async list() {
        return [...this.events];
    }
    async clear() {
        this.events = [];
    }
}
function buildService(input) {
    const db = new stage1_db_1.Stage1Db();
    const clock = new FakeClock();
    const runDueCalls = [];
    const runner = {
        async runDue() {
            runDueCalls.push(runDueCalls.length + 1);
            const now = await clock.now();
            db.cashLedgerEntry.create({
                data: {
                    direction: 'inflow',
                    amountFen: 100n,
                    bizType: 'order_wechat',
                    bizId: `sim-${runDueCalls.length}`,
                    occurredAt: now,
                    createdAt: now,
                },
            });
            db.order.create({
                data: {
                    status: 'paid',
                    placedAt: now,
                    createdAt: now,
                    updatedAt: now,
                },
            });
        },
    };
    const env = (0, stage1_harness_1.stage1Env)({
        simulationEnabled: input.enabled,
        ...input.env,
    });
    const store = new MemoryStore();
    const service = new simulation_service_1.SimulationService(clock, runner, db, {}, {}, {}, {}, {}, {}, {}, {}, {}, { configuredTime: async () => '09:00' }, store, env);
    return { db, clock, service, store, runDueCalls, env };
}
describe('simulation service', () => {
    it('refuses everything when SIMULATION_ENABLED is off', async () => {
        const { service } = buildService({ enabled: false });
        await expect(service.status()).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(service.timeline()).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(service.step({ byMinutes: 5 })).rejects.toBeInstanceOf(common_1.ForbiddenException);
        await expect(service.reset()).rejects.toBeInstanceOf(common_1.ForbiddenException);
    });
    it('requires a clock override before stepping, then advances and records a diff', async () => {
        const { service } = buildService({ enabled: true });
        await expect(service.step({ byMinutes: 5 })).rejects.toThrow('请先设置仿真时钟起点');
        await service.setClock('2026-11-14T08:00:00.000Z');
        const before = await service.status();
        expect(before.clock.source).toBe('override');
        expect(before.clock.override).toBe('2026-11-14T08:00:00.000Z');
        const { event } = await service.step({ to: '2026-11-14T09:00:00.000Z' });
        expect(event.action).toBe('step');
        expect(event.detail.from).toBe('2026-11-14T08:00:00.000Z');
        expect(event.detail.to).toBe('2026-11-14T09:00:00.000Z');
        expect(event.diff).toMatchObject({
            cash: { inflow: 100, outflow: 0 },
            counts: { orders: 1 },
        });
        const timeline = await service.timeline();
        expect(timeline.events.map((row) => row.action)).toEqual(['set_clock', 'step']);
        expect((await service.status()).clock.override).toBe('2026-11-14T09:00:00.000Z');
    });
    it('advances by minutes and rejects non-forward targets', async () => {
        const { service } = buildService({ enabled: true });
        await service.setClock('2026-11-14T08:00:00.000Z');
        await service.step({ byMinutes: 90 });
        expect((await service.status()).clock.override).toBe('2026-11-14T09:30:00.000Z');
        await expect(service.step({ to: '2026-11-14T09:00:00.000Z' })).rejects.toThrow('目标时刻必须晚于当前仿真时刻');
        await expect(service.step({ byMinutes: 0 })).rejects.toThrow('byMinutes');
        await expect(service.step({ to: 'not-a-date' })).rejects.toThrow('无效的 ISO 时间');
    });
    it('clears the clock and resets the timeline', async () => {
        const { service } = buildService({ enabled: true });
        await service.setClock('2026-11-14T08:00:00.000Z');
        await service.step({ byMinutes: 5 });
        await service.clearClock();
        expect((await service.status()).clock.source).toBe('real');
        await expect(service.step({ byMinutes: 5 })).rejects.toThrow('请先设置仿真时钟起点');
        await service.reset();
        expect((await service.timeline()).events).toHaveLength(0);
    });
});
//# sourceMappingURL=simulation.service.spec.js.map