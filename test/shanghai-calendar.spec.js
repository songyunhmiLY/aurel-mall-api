"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const shanghai_calendar_1 = require("../src/common/clock/shanghai-calendar");
describe('Asia/Shanghai calendar', () => {
    it('uses the Shanghai day that starts at 16:00 UTC', () => {
        const lateEvening = new Date('2026-11-12T15:30:00.000Z');
        expect((0, shanghai_calendar_1.startOfShanghaiDay)(lateEvening).toISOString()).toBe('2026-11-11T16:00:00.000Z');
        expect((0, shanghai_calendar_1.shanghaiBizDate)(lateEvening)).toBe('2026-11-12');
        const justAfterMidnight = new Date('2026-11-12T16:30:00.000Z');
        expect((0, shanghai_calendar_1.startOfShanghaiDay)(justAfterMidnight).toISOString()).toBe('2026-11-12T16:00:00.000Z');
        expect((0, shanghai_calendar_1.shanghaiBizDate)(justAfterMidnight)).toBe('2026-11-13');
    });
    it('steps across Shanghai midnights, including the month boundary', () => {
        expect((0, shanghai_calendar_1.previousShanghaiDate)('2026-04-01')).toBe('2026-03-31');
        expect((0, shanghai_calendar_1.nextShanghaiDate)('2026-03-31')).toBe('2026-04-01');
        expect((0, shanghai_calendar_1.shanghaiBizDate)(new Date('2026-04-01T15:59:00.000Z'))).toBe('2026-04-01');
        expect((0, shanghai_calendar_1.shanghaiBizDate)(new Date('2026-04-01T16:00:00.000Z'))).toBe('2026-04-02');
    });
    it('starts the month on the Shanghai first day', () => {
        const instant = new Date('2026-11-12T16:30:00.000Z');
        expect((0, shanghai_calendar_1.startOfShanghaiMonth)(instant).toISOString()).toBe('2026-10-31T16:00:00.000Z');
        expect((0, shanghai_calendar_1.startOfShanghaiMonth)(new Date('2026-03-01T00:00:00+08:00')).toISOString()).toBe('2026-02-28T16:00:00.000Z');
    });
});
//# sourceMappingURL=shanghai-calendar.spec.js.map