import COS from 'cos-nodejs-sdk-v5';

export interface CosCredentials {
  secretId: string;
  secretKey: string;
  bucket: string;
  region: string;
}

export interface CosPutResult {
  /** 对象在 Bucket 内的键（不含域名）。 */
  key: string;
  /** COS 返回的 ETag。 */
  etag: string | null;
}

/** COS 最小封装，便于测试替换。用抽象类以作为 NestJS DI token。 */
export abstract class CosClientPort {
  abstract putObject(input: {
    credentials: CosCredentials;
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<CosPutResult>;
  abstract deleteObject(input: {
    credentials: CosCredentials;
    key: string;
  }): Promise<void>;
  abstract headBucket(credentials: CosCredentials): Promise<void>;
}

/** 用 SDK 实例实现。SDK 是 callback 风格，这里包成 Promise。 */
export class CosSdkClient implements CosClientPort {
  private readonly instances = new Map<string, COS>();

  private instance(credentials: CosCredentials): COS {
    const cacheKey = `${credentials.secretId}|${credentials.secretKey}`;
    let sdk = this.instances.get(cacheKey);
    if (!sdk) {
      sdk = new COS({
        SecretId: credentials.secretId,
        SecretKey: credentials.secretKey,
      });
      this.instances.set(cacheKey, sdk);
    }
    return sdk;
  }

  async putObject(input: {
    credentials: CosCredentials;
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<CosPutResult> {
    const sdk = this.instance(input.credentials);
    await new Promise<void>((resolve, reject) => {
      sdk.putObject(
        {
          Bucket: input.credentials.bucket,
          Region: input.credentials.region,
          Key: input.key,
          Body: input.body,
          ContentType: input.contentType,
        },
        (error: unknown) => {
          if (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
            return;
          }
          resolve();
        },
      );
    });
    return { key: input.key, etag: null };
  }

  async deleteObject(input: {
    credentials: CosCredentials;
    key: string;
  }): Promise<void> {
    const sdk = this.instance(input.credentials);
    await new Promise<void>((resolve, reject) => {
      sdk.deleteObject(
        {
          Bucket: input.credentials.bucket,
          Region: input.credentials.region,
          Key: input.key,
        },
        (error: unknown) => {
          if (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
            return;
          }
          resolve();
        },
      );
    });
  }

  async headBucket(credentials: CosCredentials): Promise<void> {
    const sdk = this.instance(credentials);
    await new Promise<void>((resolve, reject) => {
      sdk.headBucket(
        { Bucket: credentials.bucket, Region: credentials.region },
        (error: unknown) => {
          if (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
            return;
          }
          resolve();
        },
      );
    });
  }
}
