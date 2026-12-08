"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_crypto_1 = require("node:crypto");
const wechat_pay_crypto_1 = require("../src/modules/payments/wechat-pay-crypto");
const test_merchant_certificate_1 = require("./support/test-merchant-certificate");
const API_V3_KEY = '0123456789abcdef0123456789abcdef';
describe('wechat pay crypto', () => {
    const material = (0, test_merchant_certificate_1.generateMerchantCertificate)();
    const other = (0, test_merchant_certificate_1.generateMerchantCertificate)();
    const publicKeyPem = new node_crypto_1.X509Certificate(material.certificatePem).publicKey
        .export({ type: 'spki', format: 'pem' })
        .toString();
    it('parses a merchant certificate bundle and rejects a mismatched key', () => {
        const parsed = (0, wechat_pay_crypto_1.parseMerchantCertificateMaterial)(material.bundle);
        const certificate = new node_crypto_1.X509Certificate(material.certificatePem);
        expect(parsed.serialNumber).toBe(certificate.serialNumber.toUpperCase());
        expect(parsed.privateKeyPem).toContain('PRIVATE KEY');
        expect(() => (0, wechat_pay_crypto_1.parseMerchantCertificateMaterial)(material.certificatePem)).toThrow(/私钥/);
        expect(() => (0, wechat_pay_crypto_1.parseMerchantCertificateMaterial)(`${material.certificatePem}\n${other.privateKeyPem}`)).toThrow(/不匹配/);
    });
    it('round-trips an AEAD payload and masks the api v3 key', () => {
        const nonce = 'aurel-nonce-value';
        const associatedData = 'transaction';
        const plain = '{"trade_state":"SUCCESS","amount":{"total":100}}';
        const ciphertext = encrypt(API_V3_KEY, nonce, associatedData, plain);
        expect((0, wechat_pay_crypto_1.decryptWechatAesGcm)({ apiV3Key: API_V3_KEY, nonce, associatedData, ciphertext })).toBe(plain);
        expect(() => (0, wechat_pay_crypto_1.decryptWechatAesGcm)({
            apiV3Key: 'ffffffffffffffffffffffffffffffff',
            nonce,
            associatedData,
            ciphertext,
        })).toThrow();
        const masked = (0, wechat_pay_crypto_1.maskApiV3Key)(API_V3_KEY);
        expect(masked).toBe(`${'*'.repeat(28)}cdef`);
        expect(masked).not.toContain(API_V3_KEY);
    });
    it('signs a request and a jsapi pay invocation', () => {
        const signature = (0, wechat_pay_crypto_1.signWechatRequest)({
            method: 'POST',
            urlPath: '/v3/pay/transactions/jsapi',
            timestamp: '1700000000',
            nonce: 'nonce-1',
            body: '{}',
            privateKeyPem: material.privateKeyPem,
        });
        const header = (0, wechat_pay_crypto_1.buildAuthorizationHeader)({
            merchantId: '1900000109',
            serialNumber: 'ABC',
            nonce: 'nonce-1',
            timestamp: '1700000000',
            signature,
        });
        expect(header).toContain('mchid="1900000109"');
        expect(header).toContain('serial_no="ABC"');
        expect((0, node_crypto_1.verify)('RSA-SHA256', Buffer.from('POST\n/v3/pay/transactions/jsapi\n1700000000\nnonce-1\n{}\n'), publicKeyPem, Buffer.from(signature, 'base64'))).toBe(true);
        const body = '{"out_trade_no":"W1"}';
        const callbackMessage = `1700000000\nnonce-2\n${body}\n`;
        const callbackSignature = (0, node_crypto_1.sign)('RSA-SHA256', Buffer.from(callbackMessage), (0, node_crypto_1.createPrivateKey)(material.privateKeyPem)).toString('base64');
        expect((0, wechat_pay_crypto_1.verifyWechatCallbackSignature)({
            timestamp: '1700000000',
            nonce: 'nonce-2',
            body,
            signature: callbackSignature,
            publicKeyPem,
        })).toBe(true);
        expect((0, wechat_pay_crypto_1.verifyWechatCallbackSignature)({
            timestamp: '1700000000',
            nonce: 'nonce-2',
            body: `${body} `,
            signature: callbackSignature,
            publicKeyPem,
        })).toBe(false);
        const paySign = (0, wechat_pay_crypto_1.signJsapiPay)({
            appId: 'wx-app',
            timestamp: '1700000000',
            nonce: 'nonce-3',
            prepayId: 'prepay-1',
            privateKeyPem: material.privateKeyPem,
        });
        const verifier = (0, node_crypto_1.createVerify)('RSA-SHA256');
        verifier.update('wx-app\n1700000000\nnonce-3\nprepay_id=prepay-1\n');
        verifier.end();
        expect(verifier.verify(publicKeyPem, paySign, 'base64')).toBe(true);
        expect((0, wechat_pay_crypto_1.isWechatTimestampFresh)('1700000000', new Date(1700000000 * 1000))).toBe(true);
        expect((0, wechat_pay_crypto_1.isWechatTimestampFresh)('1700000000', new Date((1700000000 + 301) * 1000))).toBe(false);
    });
});
function encrypt(apiV3Key, nonce, associatedData, plain) {
    const cipher = (0, node_crypto_1.createCipheriv)('aes-256-gcm', Buffer.from(apiV3Key), Buffer.from(nonce));
    cipher.setAAD(Buffer.from(associatedData));
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64');
}
//# sourceMappingURL=wechat-pay-crypto.spec.js.map