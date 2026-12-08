"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const schemaDir = (0, node_path_1.join)(__dirname, '..', 'prisma', 'schema');
function stripComments(source) {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}
function readPrisma() {
    return stripComments((0, node_fs_1.readdirSync)(schemaDir)
        .filter((name) => name.endsWith('.prisma'))
        .map((name) => (0, node_fs_1.readFileSync)((0, node_path_1.join)(schemaDir, name), 'utf8'))
        .join('\n'));
}
function readMigrations() {
    const root = (0, node_path_1.join)(schemaDir, 'migrations');
    const files = [];
    const walk = (dir) => {
        for (const entry of (0, node_fs_1.readdirSync)(dir)) {
            const path = (0, node_path_1.join)(dir, entry);
            if ((0, node_fs_1.statSync)(path).isDirectory()) {
                walk(path);
            }
            else if (entry === 'migration.sql') {
                files.push((0, node_fs_1.readFileSync)(path, 'utf8'));
            }
        }
    };
    walk(root);
    return files.join('\n');
}
describe('schema has no enforced foreign keys or database business clocks', () => {
    const prisma = readPrisma();
    const sql = readMigrations();
    it('does not declare prisma relations or current-timestamp defaults', () => {
        expect(prisma).not.toMatch(/@relation\b/);
        expect(prisma).not.toMatch(/@updatedAt\b/);
        expect(prisma).not.toMatch(/@default\(\s*now\(\s*\)\s*\)/);
        expect(prisma).not.toMatch(/\bonDelete\b|\bonUpdate\b/);
    });
    it('does not emit foreign keys or CURRENT_TIMESTAMP', () => {
        expect(sql).not.toMatch(/FOREIGN KEY/i);
        expect(sql).not.toMatch(/\bREFERENCES\b/i);
        expect(sql).not.toMatch(/CURRENT_TIMESTAMP/i);
        expect(sql).not.toMatch(/\bNOW\(\)/i);
        expect(sql).toMatch(/CREATE TABLE `users`/);
        expect(sql).toMatch(/CREATE TABLE `admin_settings`/);
        expect(sql).toMatch(/CREATE TABLE `red_packet_rounds`/);
    });
});
//# sourceMappingURL=schema-constraints.spec.js.map