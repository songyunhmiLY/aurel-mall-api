import { TextDecoder } from 'node:util';

/**
 * multer/busboy 可能把 multipart 中的 UTF-8 文件名按 latin1 解码，
 * 于是中文入库后变成「æ...」之类的乱码。仅在能严格还原为 UTF-8 时修复，
 * 正常中文、普通英文及无法还原的文件名保持原样。
 */
export function normalizeUploadFileName(name: string): string {
  if (!name || !/[^\x00-\x7F]/.test(name)) return name;

  try {
    const bytes = Buffer.from(name, 'latin1');
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (decoded === name || decoded.includes('\uFFFD') || /[\u0000-\u001F\u007F]/.test(decoded)) {
      return name;
    }
    return decoded;
  } catch {
    return name;
  }
}
