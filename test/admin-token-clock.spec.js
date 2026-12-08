"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const common_1 = require("@nestjs/common");
const dotenv_1 = require("dotenv");
const admin_token_service_1 = require("../src/common/auth/admin-token.service");
const app_env_1 = require("../src/config/app-env");
const stage1_harness_1 = require("./support/stage1-harness");
const example = (0, dotenv_1.parse)((0, node_fs_1.readFileSync)((0, node_path_1.join)(__dirname, '..', '.env.example')));
const env = (0, app_env_1.parseAppEnv)(example);
describe('admin token lifetime', () => {
    function build() {
        const clock = new stage1_harness_1.MutableClock();
        const tokens = new admin_token_service_1.AdminTokenService(clock, env);
        return { clock, tokens };
    }
    it('survives a clock override that jumps forward by a year', async () => {
        const { clock, tokens } = build();
        const issued = await tokens.issue({ id: 4n, username: 'root' });
        clock.current = new Date('2027-11-13T00:00:00.000Z');
        await expect(tokens.verify(issued.token)).resolves.toMatchObject({
            sub: 4n,
            username: 'root',
        });
    });
    it('survives a clock override that jumps backwards', async () => {
        const { clock, tokens } = build();
        const issued = await tokens.issue({ id: 4n, username: 'root' });
        clock.current = new Date('2026-01-01T00:00:00.000Z');
        await expect(tokens.verify(issued.token)).resolves.toMatchObject({ sub: 4n });
    });
    it('still expires once the real twelve hours are up', async () => {
        const { clock, tokens } = build();
        const issued = await tokens.issue({ id: 4n, username: 'root' });
        clock.realCurrent = new Date('2026-11-13T12:00:00.000Z');
        await expect(tokens.verify(issued.token)).rejects.toBeInstanceOf(common_1.UnauthorizedException);
    });
});
//# sourceMappingURL=admin-token-clock.spec.js.map