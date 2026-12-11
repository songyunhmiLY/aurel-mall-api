import { UnauthorizedException } from '@nestjs/common';
import {
  createCipheriv,
  createPrivateKey,
  createSign,
  generateKeyPairSync,
} from 'node:crypto';
import type { ClockService } from '../src/common/clock/clock.service';
import { WechatPayGateway, type WechatNotifyHeaders } from '../src/modules/payments/wechat-pay.gateway';
import type { WechatPayCredentials } from '../src/modules/payments/wechat-pay-settings.service';

const API_V3_KEY = '0123456789abcdef0123456789abcdef';
const PUBLIC_KEY_ID = 'PUB_KEY_ID_0111200779532026120400112137000200';
const NOW = new Date('2026-12-11T00:00:00.000Z');
const TIMESTAMP = Math.floor(NOW.getTime() / 1000).toString();
const NONCE = 'test-nonce';

interface SignedNotify {
  rawBody: string;
  headers: WechatNotifyHeaders;
}

/** 用指定私钥构造一个签名正确、resource 加密完整的回调报文。 */
function buildNotify(privateKeyPem: string, serial: string): SignedNotify {
  const plain = JSON.stringify({
    out_trade_no: 'ORDER-1',
    transaction_id: 'TX-1',
    trade_state: 'SUCCESS',
    mchid: '1005366368',
    amount: { total: 70 },
  });
  const nonce = 'resource-nonce';
  const associatedData = 'transaction';
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(API_V3_KEY), Buffer.from(nonce));
  cipher.setAAD(Buffer.from(associatedData));
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const ciphertext = Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64');
  const rawBody = JSON.stringify({
    resource: { algorithm: 'AEAD_AES_256_GCM', nonce, associated_data: associatedData, ciphertext },
  });
  const signer = createSign('RSA-SHA256');
  signer.update(`${TIMESTAMP}\n${NONCE}\n${rawBody}\n`);
  signer.end();
  const signature = signer.sign(createPrivateKey(privateKeyPem)).toString('base64');
  return {
    rawBody,
    headers: { timestamp: TIMESTAMP, nonce: NONCE, signature, serial },
  };
}

function buildCredentials(publicKeyPem: string): WechatPayCredentials {
  return {
    merchantId: '1005366368',
    apiV3Key: API_V3_KEY,
    certificatePem: '',
    privateKeyPem: '',
    serialNumber: '',
    publicKeyId: PUBLIC_KEY_ID,
    publicKeyPem,
  };
}

describe('wechat pay gateway verification key selection', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const clock = { now: async () => NOW } as unknown as ClockService;
  const gateway = new WechatPayGateway(clock);

  it('verifies a public-key-mode callback using the configured public key', async () => {
    const notify = buildNotify(privateKeyPem, PUBLIC_KEY_ID);
    const trade = await gateway.verifyAndDecrypt(
      buildCredentials(publicKeyPem),
      notify.rawBody,
      notify.headers,
    );
    expect(trade.outTradeNo).toBe('ORDER-1');
    expect(trade.amountFen).toBe(70);
  });

  it('rejects a callback whose public key id does not match configuration', async () => {
    const notify = buildNotify(privateKeyPem, 'PUB_KEY_ID_0000000000000000000099999999999999');
    await expect(
      gateway.verifyAndDecrypt(buildCredentials(publicKeyPem), notify.rawBody, notify.headers),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a public-key-mode callback when no public key is configured', async () => {
    const notify = buildNotify(privateKeyPem, PUBLIC_KEY_ID);
    const credentials = buildCredentials(publicKeyPem);
    delete credentials.publicKeyPem;
    await expect(
      gateway.verifyAndDecrypt(credentials, notify.rawBody, notify.headers),
    ).rejects.toThrow(/公钥尚未配置/);
  });

  it('rejects a callback signed with a different key', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const otherPrivateKeyPem = other.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const notify = buildNotify(otherPrivateKeyPem, PUBLIC_KEY_ID);
    await expect(
      gateway.verifyAndDecrypt(buildCredentials(publicKeyPem), notify.rawBody, notify.headers),
    ).rejects.toThrow(/签名无效/);
  });
});
