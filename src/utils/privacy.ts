export const SENSITIVE_MIME_TYPES = [
  'x-kde-passwordManagerHint',
  'application/x-keepassxc-secret',
  'x-gnome-passwordManagerHint',
  'application/x-gnome-password-manager-hint',
] as const;

export function hasSensitiveMimeType(mimeTypes: readonly string[]): boolean {
  return mimeTypes.some((mimeType) => (SENSITIVE_MIME_TYPES as readonly string[]).includes(mimeType));
}

export function matchesExclusionRegex(text: string, patterns: readonly string[]): boolean {
  for (const rawPattern of patterns) {
    const pattern = rawPattern.trim();
    if (!pattern) {
      continue;
    }

    try {
      const regex = new RegExp(pattern);
      if (regex.test(text)) {
        return true;
      }
    } catch (_err) {
      // Ignore invalid user-supplied regex patterns
    }
  }

  return false;
}

export function normalizePlainText(text: string): string {
  return text
    .trim()
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
}
