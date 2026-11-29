import { hasSensitiveMimeType, matchesExclusionRegex, normalizePlainText } from '@pano/utils/privacy';

describe('privacy', () => {
  it('detects sensitive clipboard MIME types', () => {
    expect(hasSensitiveMimeType(['text/plain', 'x-kde-passwordManagerHint'])).toBe(true);
    expect(hasSensitiveMimeType(['application/x-keepassxc-secret'])).toBe(true);
    expect(hasSensitiveMimeType(['application/x-gnome-password-manager-hint'])).toBe(true);
    expect(hasSensitiveMimeType(['text/plain', 'text/html'])).toBe(false);
  });

  it('matches regex exclusion patterns safely without crashing on invalid regexes', () => {
    const patterns = ['[unclosed-regex', '^ghp_[A-Za-z0-9]{10,}$', '   '];
    expect(matchesExclusionRegex('ghp_1234567890abcdef', patterns)).toBe(true);
    expect(matchesExclusionRegex('ordinary clipboard text', patterns)).toBe(false);
  });

  it('normalizes plain text for trimmed paste', () => {
    expect(normalizePlainText('  hello\r\n\r\n\r\nworld  \n')).toBe('hello\n\nworld');
  });
});
