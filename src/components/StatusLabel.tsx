import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  PauseCircle,
  ShieldAlert,
  SkipForward,
  XCircle,
} from 'lucide-react';
import type { GoalStatus, PermissionTier, RiskLevel, StepStatus } from '../types/aegis';

export function StepStatusText({ status }: { status: StepStatus }) {
  switch (status) {
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Verified
        </span>
      );
    case 'awaiting_approval':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
          Approval Required
        </span>
      );
    case 'running':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 whitespace-nowrap">
          <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
          Executing
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Failed
        </span>
      );
    case 'rejected':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-300 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          Rejected
        </span>
      );
    case 'skipped':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <SkipForward className="w-3.5 h-3.5 shrink-0" />
          Skipped
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Queued
        </span>
      );
  }
}

export function GoalStatusText({ status }: { status: GoalStatus }) {
  switch (status) {
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          Completed
        </span>
      );
    case 'blocked':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          Needs Attention
        </span>
      );
    case 'paused':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <PauseCircle className="w-3.5 h-3.5 shrink-0" />
          Paused
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          Active
        </span>
      );
  }
}

export function formatPermissionTier(tier: PermissionTier): {
  label: string;
  colorClass: string;
} {
  switch (tier) {
    case 'safe_read':
      return { label: 'Safe Read', colorClass: 'text-emerald-400' };
    case 'elevated_write':
      return { label: 'Elevated Write', colorClass: 'text-amber-400' };
    case 'restricted_external':
      return { label: 'Restricted External', colorClass: 'text-rose-400' };
  }
}

export function formatRiskLevel(level: RiskLevel): {
  label: string;
  colorClass: string;
} {
  switch (level) {
    case 'low':
      return { label: 'Low Risk', colorClass: 'text-emerald-400' };
    case 'medium':
      return { label: 'Medium Risk', colorClass: 'text-amber-400' };
    case 'high':
      return { label: 'High Risk', colorClass: 'text-rose-400' };
  }
}
