import i18n from '../i18n';

// Locale tag matching the active UI language, for Date formatting.
export function loc(): string | undefined {
  return i18n.resolvedLanguage || i18n.language || undefined;
}

export function fmtDateTime(d: string | number | Date): string {
  return new Date(d).toLocaleString(loc());
}

export function fmtDate(d: string | number | Date): string {
  return new Date(d).toLocaleDateString(loc());
}

export function fmtTime(d: string | number | Date): string {
  return new Date(d).toLocaleTimeString(loc());
}
