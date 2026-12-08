// Fixed codes are suitable for supervisor alerts; never include provider exception text.
export function operationalAlerts(input: {
  ready: boolean;
  oldestPendingAgeMs: number;
  failedCount: number;
  backupAgeMs?: number | null;
  notificationFailures?: number;
  notificationAgeReview?: number;
  quarantinedWebhooks?: number;
  wellnessOutboxFailedCount?: number;
  wellnessOutboxOldestPendingAgeMs?: number;
  wellnessBufferUtilizationPercent?: number;
}) {
  const alerts: string[] = [];
  if (!input.ready) alerts.push('API_NOT_READY');
  if (input.failedCount > 0) alerts.push('OUTBOX_FAILED');
  if (input.oldestPendingAgeMs > 300000) alerts.push('OUTBOX_LAG');
  if (input.backupAgeMs === null) alerts.push('BACKUP_MISSING');
  else if (input.backupAgeMs !== undefined && input.backupAgeMs > 86400000)
    alerts.push('BACKUP_STALE');
  if ((input.notificationFailures ?? 0) > 0) alerts.push('NOTIFICATION_REVIEW_REQUIRED');
  if ((input.notificationAgeReview ?? 0) > 0) alerts.push('NOTIFICATION_SENDING_AGE_REVIEW');
  if ((input.quarantinedWebhooks ?? 0) > 0) alerts.push('WEBHOOK_QUARANTINED');
  if ((input.wellnessOutboxFailedCount ?? 0) > 0) alerts.push('WELLNESS_OUTBOX_FAILED');
  if ((input.wellnessOutboxOldestPendingAgeMs ?? 0) > 300000) alerts.push('WELLNESS_OUTBOX_LAG');
  if ((input.wellnessBufferUtilizationPercent ?? 0) >= 80)
    alerts.push('WELLNESS_SIMULATOR_BUFFER_HIGH');
  return alerts;
}
