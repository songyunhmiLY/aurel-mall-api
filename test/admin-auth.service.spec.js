"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const admin_jwt_guard_1 = require("../src/common/auth/admin-jwt.guard");
const admin_token_service_1 = require("../src/common/auth/admin-token.service");
const password_hasher_1 = require("../src/common/auth/password-hasher");
const api_response_1 = require("../src/common/http/api-response");
const admin_auth_service_1 = require("../src/modules/admin/admin-auth.service");
const PASSWORD = 'correct-horse';
class MutableClock {
    current = new Date('2026-11-13T00:00:00.000Z');
    async now() {
        return this.current;
    }
    async realNow() {
        return this.current;
    }
    instant(unixMs) {
        return new Date(unixMs);
    }
}
function testEnv(overrides = {}) {
    return {
        adminJwtSecret: 'test-secret-admin',
        adminBootstrapUsername: null,
        adminBootstrapPassword: null,
        adminBootstrapDisplayName: null,
        ...overrides,
    };
}
function memoryAdmins() {
    const byUsername = new Map();
    const byId = new Map();
    let nextId = 1n;
    return {
        byUsername,
        byId,
        prisma: {
            adminUser: {
                findUnique: jest.fn(async ({ where }) => {
                    if (where.username) {
                        return byUsername.get(where.username) ?? null;
                    }
                    if (where.id !== undefined) {
                        return byId.get(where.id) ?? null;
                    }
                    return null;
                }),
                create: jest.fn(async ({ data }) => {
                    if (byUsername.has(data.username)) {
                        const error = new Error('unique');
                        error.code = 'P2002';
                        throw error;
                    }
                    const row = { id: nextId++, ...data };
                    byUsername.set(row.username, row);
                    byId.set(row.id, row);
                    return row;
                }),
            },
        },
    };
}
describe('admin login', () => {
    let passwordHash;
    beforeAll(async () => {
        passwordHash = await (0, password_hasher_1.hashPassword)(PASSWORD);
    });
    function setup(status = 'active') {
        const clock = new MutableClock();
        const db = memoryAdmins();
        const tokens = new admin_token_service_1.AdminTokenService(clock, testEnv());
        const service = new admin_auth_service_1.AdminAuthService(db.prisma, clock, tokens, testEnv());
        const admin = {
            id: 4n,
            username: 'auditor',
            passwordHash,
            displayName: '审核',
            status,
            createdAt: clock.current,
            updatedAt: clock.current,
        };
        db.byUsername.set(admin.username, admin);
        db.byId.set(admin.id, admin);
        return { clock, db, tokens, service, admin };
    }
    it('returns a bearer token for the correct password', async () => {
        const { service, tokens, admin } = setup();
        const result = await service.login('auditor', PASSWORD);
        expect(result.tokenType).toBe('Bearer');
        expect(result.expiresAt).toBe('2026-11-13T12:00:00.000Z');
        expect(result.admin).toEqual({ id: admin.id, username: 'auditor', displayName: '审核' });
        const wire = JSON.stringify((0, api_response_1.toJsonSafe)(result));
        expect(wire).toContain('"id":"4"');
        expect(wire).not.toContain(PASSWORD);
        expect(wire).not.toContain(passwordHash);
        await expect(tokens.verify(result.token)).resolves.toMatchObject({
            sub: admin.id,
            username: 'auditor',
        });
        expect(passwordHash.startsWith('$argon2id$')).toBe(true);
        expect(await (0, password_hasher_1.verifyPassword)(passwordHash, PASSWORD)).toBe(true);
    });
    it('rejects a wrong password', async () => {
        const { service } = setup();
        await expect(service.login('auditor', 'wrong-password')).rejects.toBeInstanceOf(common_1.UnauthorizedException);
    });
    it('rejects an unknown username', async () => {
        const { service } = setup();
        await expect(service.login('missing', PASSWORD)).rejects.toBeInstanceOf(common_1.UnauthorizedException);
    });
    it('rejects a disabled account even with the correct password', async () => {
        const { service } = setup('disabled');
        await expect(service.login('auditor', PASSWORD)).rejects.toBeInstanceOf(common_1.UnauthorizedException);
    });
    it('bootstraps one admin and does not reset the password on the next start', async () => {
        const clock = new MutableClock();
        const db = memoryAdmins();
        const tokens = new admin_token_service_1.AdminTokenService(clock, testEnv());
        const service = new admin_auth_service_1.AdminAuthService(db.prisma, clock, tokens, testEnv({
            adminBootstrapUsername: 'root',
            adminBootstrapPassword: 'bootstrap-pass',
            adminBootstrapDisplayName: '平台',
        }));
        await service.onModuleInit();
        const created = db.byUsername.get('root');
        expect(created?.displayName).toBe('平台');
        expect(created?.status).toBe('active');
        expect(created?.passwordHash).not.toBe('bootstrap-pass');
        const firstHash = created?.passwordHash;
        await service.onModuleInit();
        expect(db.byUsername.get('root')?.passwordHash).toBe(firstHash);
        expect(db.prisma.adminUser.create).toHaveBeenCalledTimes(1);
        const login = await service.login('root', 'bootstrap-pass');
        expect(login.admin.username).toBe('root');
    });
});
describe('admin auth guard', () => {
    function context(authorization) {
        const request = {
            header(name) {
                return name.toLowerCase() === 'authorization' ? authorization : undefined;
            },
        };
        return {
            request,
            execution: {
                switchToHttp: () => ({ getRequest: () => request }),
            },
        };
    }
    it('rejects a request without a bearer token', async () => {
        const clock = new MutableClock();
        const db = memoryAdmins();
        const tokens = new admin_token_service_1.AdminTokenService(clock, testEnv());
        const guard = new admin_jwt_guard_1.AdminJwtGuard(tokens, db.prisma);
        const { execution } = context();
        await expect(guard.canActivate(execution)).rejects.toBeInstanceOf(common_1.UnauthorizedException);
    });
    it('accepts a token from a successful login and rejects it after the admin is disabled', async () => {
        const clock = new MutableClock();
        const db = memoryAdmins();
        const tokens = new admin_token_service_1.AdminTokenService(clock, testEnv());
        const service = new admin_auth_service_1.AdminAuthService(db.prisma, clock, tokens, testEnv({
            adminBootstrapUsername: 'root',
            adminBootstrapPassword: 'bootstrap-pass',
            adminBootstrapDisplayName: null,
        }));
        await service.onModuleInit();
        const login = await service.login('root', 'bootstrap-pass');
        const guard = new admin_jwt_guard_1.AdminJwtGuard(tokens, db.prisma);
        const allowed = context(`Bearer ${login.token}`);
        await expect(guard.canActivate(allowed.execution)).resolves.toBe(true);
        expect(allowed.request.admin?.username).toBe('root');
        const admin = db.byUsername.get('root');
        if (!admin) {
            throw new Error('missing admin');
        }
        admin.status = 'disabled';
        await expect(guard.canActivate(context(`Bearer ${login.token}`).execution)).rejects.toBeInstanceOf(common_1.UnauthorizedException);
        clock.current = new Date('2026-11-13T12:00:00.000Z');
        admin.status = 'active';
        await expect(guard.canActivate(context(`Bearer ${login.token}`).execution)).rejects.toBeInstanceOf(common_1.UnauthorizedException);
    });
});
//# sourceMappingURL=admin-auth.service.spec.js.map