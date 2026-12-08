"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateMerchantCertificate = generateMerchantCertificate;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
function generateMerchantCertificate() {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'aurel-cert-'));
    const keyPath = (0, node_path_1.join)(dir, 'key.pem');
    const certPath = (0, node_path_1.join)(dir, 'cert.pem');
    (0, node_child_process_1.execFileSync)('openssl', [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '2',
        '-nodes',
        '-subj',
        '/CN=aurel-mall-test',
    ], { stdio: 'ignore' });
    const certificatePem = (0, node_fs_1.readFileSync)(certPath, 'utf8');
    const privateKeyPem = (0, node_fs_1.readFileSync)(keyPath, 'utf8');
    return { certificatePem, privateKeyPem, bundle: `${certificatePem}\n${privateKeyPem}\n` };
}
//# sourceMappingURL=test-merchant-certificate.js.map