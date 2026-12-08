import { normalizeUploadFileName } from '../src/common/uploads/file-name';

describe('normalizeUploadFileName', () => {
  it('restores UTF-8 Chinese filenames decoded as latin1', () => {
    const legacy = Buffer.from('春节礼盒.png', 'utf8').toString('latin1');
    expect(normalizeUploadFileName(legacy)).toBe('春节礼盒.png');
  });

  it('keeps correctly decoded Chinese and plain ASCII names unchanged', () => {
    expect(normalizeUploadFileName('春节礼盒.png')).toBe('春节礼盒.png');
    expect(normalizeUploadFileName('banner-2026.png')).toBe('banner-2026.png');
    expect(normalizeUploadFileName('')).toBe('');
  });

  it('keeps legitimate non-UTF-8 latin1 names unchanged', () => {
    expect(normalizeUploadFileName('café.png')).toBe('café.png');
  });
});
