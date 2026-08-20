import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { createZipBlobUrl, normalizeZipFiles } from './blob-output';

describe('Blob and ZIP output boundary', () => {
  it('allows internal dots but rejects path traversal and control characters', () => {
    expect(normalizeZipFiles([
      { name: 'report-v1..2.md', content: '# Report' },
    ])).toEqual([{ name: 'report-v1..2.md', content: '# Report' }]);
    expect(normalizeZipFiles([{ name: '..', content: 'bad' }])).toBeNull();
    expect(normalizeZipFiles([{ name: 'nested/file.md', content: 'bad' }])).toBeNull();
    expect(normalizeZipFiles([{ name: 'report\u0000.md', content: 'bad' }])).toBeNull();
    expect(normalizeZipFiles([
      { name: 'same.md', content: 'one' },
      { name: 'same.md', content: 'two' },
    ])).toBeNull();
  });

  it('creates a ZIP that preserves safe member names', async () => {
    const original = URL.createObjectURL;
    const originalBlob = globalThis.Blob;
    let captured: { parts: BlobPart[] } | undefined;
    class CapturedBlob {
      parts: BlobPart[];

      constructor(parts: BlobPart[]) {
        this.parts = parts;
      }
    }
    globalThis.Blob = CapturedBlob as unknown as typeof Blob;
    URL.createObjectURL = ((blob: Blob) => {
      captured = blob as unknown as { parts: BlobPart[] };
      return 'blob:test';
    }) as typeof URL.createObjectURL;
    try {
      expect(createZipBlobUrl([
        { name: 'report-v1..2.md', content: '# Report' },
      ])).toBe('blob:test');
    } finally {
      URL.createObjectURL = original;
      globalThis.Blob = originalBlob;
    }

    expect(captured).toBeDefined();
    const bytes = new Uint8Array(captured?.parts[0] as Uint8Array);
    const files = unzipSync(bytes);
    expect(strFromU8(files['report-v1..2.md'] as Uint8Array)).toBe('# Report');
  });
});
