import { isSafePreviewUrl, parseHtmlMetadata } from '@pano/utils/linkParser';

describe('linkParser', () => {
  it('blocks local, private, and non-http preview URLs', () => {
    expect(isSafePreviewUrl('http://localhost:3000/test')).toBe(false);
    expect(isSafePreviewUrl('https://sub.localhost/path')).toBe(false);
    expect(isSafePreviewUrl('http://printer.local/')).toBe(false);
    expect(isSafePreviewUrl('http://127.0.0.1:8080/admin')).toBe(false);
    expect(isSafePreviewUrl('http://10.0.0.5/secret')).toBe(false);
    expect(isSafePreviewUrl('http://172.16.4.2/internal')).toBe(false);
    expect(isSafePreviewUrl('http://192.168.1.1/')).toBe(false);
    expect(isSafePreviewUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isSafePreviewUrl('http://[::1]:8000/')).toBe(false);
    expect(isSafePreviewUrl('file:///etc/passwd')).toBe(false);
  });

  it('allows public http and https preview URLs', () => {
    expect(isSafePreviewUrl('https://gnome.org')).toBe(true);
    expect(isSafePreviewUrl('http://example.com/article?id=1')).toBe(true);
    expect(isSafePreviewUrl('https://172.32.0.1/public')).toBe(true);
  });

  it('parses OpenGraph metadata and resolves relative image URLs', () => {
    const html = `
      <html>
        <head>
          <title>Fallback Title</title>
          <meta property="og:title" content="GNOME Extensions" />
          <meta name="description" content="Build extensions for GNOME Shell" />
          <meta property="og:image" content="/assets/preview.png" />
        </head>
      </html>
    `;
    const meta = parseHtmlMetadata(html, 'https://gjs.guide/extensions/');
    expect(meta.title).toBe('GNOME Extensions');
    expect(meta.description).toBe('Build extensions for GNOME Shell');
    expect(meta.imageUrl).toBe('https://gjs.guide/assets/preview.png');
  });

  it('falls back to <title> when og:title is absent', () => {
    const html = '<html><head><title>Plain Page Title</title></head></html>';
    const meta = parseHtmlMetadata(html, 'https://example.org/page');
    expect(meta.title).toBe('Plain Page Title');
    expect(meta.description).toBe(undefined);
    expect(meta.imageUrl).toBe(undefined);
  });
});
