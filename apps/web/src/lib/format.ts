import type { AssessmentStatus, MoneyFigure } from '@nautilus/shared';

export function formatDate(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

export function formatShortDate(iso?: string | null): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return String(iso);
  }
}

export function formatMoney(fig: MoneyFigure | null | undefined): string {
  if (!fig) return 'Insufficient information';
  if (fig.basis === 'unknown' || (fig.min == null && fig.max == null)) {
    return `Insufficient information${fig.notes ? ` - ${fig.notes}` : ''}`;
  }
  const fmt = (n: number) =>
    `${fig.currency === 'USD' ? '$' : `${fig.currency} `}${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  const range =
    fig.min != null && fig.max != null
      ? `${fmt(fig.min)} - ${fmt(fig.max)}`
      : fmt((fig.min ?? fig.max) as number);
  const basis = fig.basis === 'verified' ? 'verified input' : 'estimate';
  return `${range} (${basis})`;
}

export function formatUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export interface StatusStyle {
  label: string;
  className: string;
  dot?: string;
}

const STATUS_STYLES: Record<AssessmentStatus, StatusStyle> = {
  Draft: { label: 'Draft', className: 'bg-slate-100 text-slate-600' },
  Submitted: { label: 'Submitted', className: 'bg-blue-50 text-blue-700', dot: 'bg-blue-500' },
  Analyzing: { label: 'AI analyzing…', className: 'bg-blue-50 text-blue-700', dot: 'bg-blue-500 animate-pulse' },
  'Preliminary Ready': { label: 'Preliminary ready', className: 'bg-indigo-50 text-indigo-700' },
  'Awaiting Payment': { label: 'Awaiting payment', className: 'bg-amber-50 text-amber-700' },
  Paid: { label: 'Paid', className: 'bg-teal-50 text-teal-700' },
  'Generating Detailed Report': {
    label: 'Generating detailed report…',
    className: 'bg-blue-50 text-blue-700',
    dot: 'bg-blue-500 animate-pulse',
  },
  'Generating Executive Report': {
    label: 'Generating executive report…',
    className: 'bg-blue-50 text-blue-700',
    dot: 'bg-blue-500 animate-pulse',
  },
  'Pending Human Review': { label: 'Pending human review', className: 'bg-purple-50 text-purple-700' },
  'Changes Requested': { label: 'Changes requested', className: 'bg-orange-50 text-orange-700' },
  Approved: { label: 'Approved', className: 'bg-green-50 text-green-700' },
  Delivered: { label: 'Delivered', className: 'bg-emerald-50 text-emerald-700' },
  Failed: { label: 'Failed', className: 'bg-red-50 text-red-700' },
};

export function statusStyle(status: AssessmentStatus): StatusStyle {
  return STATUS_STYLES[status] ?? { label: status, className: 'bg-slate-100 text-slate-600' };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}