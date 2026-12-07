import { formatDate as uiFormatDate, isISODate } from '@ui-sdk/core/date';
import { formatNumber as uiFormatNumber } from '@ui-sdk/core/number';
import { compactUri, extractLocalLabel } from '../a2ui/rdf-analyzer';

function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((v) => String(v ?? '')).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.value === 'string') return obj.value;
    if (typeof obj['@id'] === 'string') return obj['@id'];
    return JSON.stringify(value);
  }
  return String(value);
}

function formatDatePipe(raw: unknown, arg?: string): string {
  const str = toText(raw).trim();
  if (!str) return '';

  // Support YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss...
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch && isISODate(isoMatch[1])) {
    try {
      const style = arg === 'short' ? ({ dateStyle: 'medium' } as const) : undefined;
      return uiFormatDate(isoMatch[1], 'en-US', style);
    } catch {
      return isoMatch[1];
    }
  }

  if (/^\d{4}$/.test(str)) {
    return str;
  }

  const parsed = Date.parse(str);
  if (Number.isFinite(parsed)) {
    try {
      return new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(new Date(parsed));
    } catch {
      return str;
    }
  }

  return str;
}

function formatNumberPipe(raw: unknown, arg?: string): string {
  if (raw === null || raw === undefined || raw === '') return '';
  const num = typeof raw === 'number' ? raw : Number(toText(raw).trim());
  if (!Number.isFinite(num)) return toText(raw);

  try {
    if (arg === 'compact') {
      return uiFormatNumber(num, 'en-US', { notation: 'compact', maximumFractionDigits: 1 });
    }
    if (arg === 'percent') {
      return uiFormatNumber(num, 'en-US', { style: 'percent' });
    }
    return uiFormatNumber(num, 'en-US');
  } catch {
    return String(num);
  }
}

function initialsPipe(raw: unknown): string {
  const str = toText(raw).trim();
  if (!str) return '?';
  const words = str.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] ?? ''}${words[words.length - 1][0] ?? ''}`.toUpperCase();
  }
  return str.slice(0, 2).toUpperCase();
}

function percentPipe(raw: unknown, arg?: string): string {
  const num = typeof raw === 'number' ? raw : Number(toText(raw).trim());
  if (!Number.isFinite(num)) return '0';
  const max = arg ? Number(arg) : 100;
  const denom = Number.isFinite(max) && max > 0 ? max : 100;
  const pct = Math.max(0, Math.min(100, Math.round((num / denom) * 100)));
  return String(pct);
}

export function applySinglePipe(raw: unknown, spec: string): unknown {
  const colonIdx = spec.indexOf(':');
  const name = (colonIdx >= 0 ? spec.slice(0, colonIdx) : spec).trim();
  const arg = colonIdx >= 0 ? spec.slice(colonIdx + 1).trim() : undefined;

  switch (name) {
    case 'compactUri':
      return compactUri(toText(raw));
    case 'localName':
      return extractLocalLabel(compactUri(toText(raw)));
    case 'formatDate':
      return formatDatePipe(raw, arg);
    case 'formatNumber':
      return formatNumberPipe(raw, arg);
    case 'initials':
      return initialsPipe(raw);
    case 'uppercase':
      return toText(raw).toUpperCase();
    case 'lowercase':
      return toText(raw).toLowerCase();
    case 'capitalize': {
      const s = toText(raw);
      return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
    }
    case 'truncate': {
      const limit = arg && Number.isFinite(Number(arg)) ? Math.max(1, Number(arg)) : 120;
      const s = toText(raw);
      return s.length > limit ? `${s.slice(0, limit).trimEnd()}…` : s;
    }
    case 'join': {
      const sep = arg !== undefined ? arg : ', ';
      return Array.isArray(raw) ? raw.map((v) => String(v ?? '')).filter(Boolean).join(sep) : toText(raw);
    }
    case 'count': {
      if (Array.isArray(raw)) return raw.length;
      if (raw === null || raw === undefined || raw === '') return 0;
      return 1;
    }
    case 'default': {
      const empty =
        raw === null ||
        raw === undefined ||
        raw === '' ||
        (Array.isArray(raw) && raw.length === 0);
      return empty ? (arg ?? '') : raw;
    }
    case 'percent':
      return percentPipe(raw, arg);
    default:
      return raw;
  }
}

export function applyTemplatePipes(rawValue: unknown, pipeChain: string): string {
  const pipes = pipeChain
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);

  let current: unknown = rawValue;
  for (const pipe of pipes) {
    current = applySinglePipe(current, pipe);
  }
  return toText(current);
}

function isTruthyValue(val: unknown): boolean {
  if (val === undefined || val === null || val === false || val === '' || val === 0) {
    return false;
  }
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

function stripQuotes(token: string): string {
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'"))
  ) {
    return token.slice(1, -1);
  }
  return token;
}

export function evaluateIfCondition(
  expression: string,
  getVal: (path: string) => unknown,
): boolean {
  const trimmed = expression.trim();
  if (!trimmed) return false;

  const opMatch = trimmed.match(/^(eq|ne|gt|lt|gte|lte|contains)\s+([a-zA-Z0-9_.-]+)\s+(.+)$/);
  if (!opMatch) {
    return isTruthyValue(getVal(trimmed));
  }

  const [, op, field, rawRhs] = opMatch;
  const lhs = getVal(field);
  const rhsText = stripQuotes(rawRhs.trim());

  switch (op) {
    case 'eq':
      return String(lhs ?? '') === rhsText;
    case 'ne':
      return String(lhs ?? '') !== rhsText;
    case 'gt':
      return Number(lhs) > Number(rhsText);
    case 'lt':
      return Number(lhs) < Number(rhsText);
    case 'gte':
      return Number(lhs) >= Number(rhsText);
    case 'lte':
      return Number(lhs) <= Number(rhsText);
    case 'contains': {
      if (Array.isArray(lhs)) {
        return lhs.some((v) => String(v ?? '').toLowerCase().includes(rhsText.toLowerCase()));
      }
      return String(lhs ?? '').toLowerCase().includes(rhsText.toLowerCase());
    }
    default:
      return false;
  }
}
