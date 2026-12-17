import { labLogoSchema } from '@lims/shared';
import { detectImageType } from './settings.service';

describe('Logo du laboratoire', () => {
  it('reconnaît PNG et JPEG par leur signature, refuse le reste', () => {
    expect(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))).toBe('image/png');
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))).toBe('image/jpeg');
    expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
    expect(detectImageType(Buffer.from('<svg/>'))).toBeNull();
  });

  it('n’accepte que PNG ou JPEG en base64', () => {
    expect(labLogoSchema.safeParse({ mimeType: 'image/png', contentBase64: 'iVBORw0KGgo=' }).success).toBe(true);
    expect(labLogoSchema.safeParse({ mimeType: 'image/svg+xml', contentBase64: 'PHN2Zy8+' }).success).toBe(false);
    expect(labLogoSchema.safeParse({ mimeType: 'image/png', contentBase64: 'data:image/png;base64,xx' }).success).toBe(false);
  });
});
