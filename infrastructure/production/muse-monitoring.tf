# R242: the PROD command service writes Muse's counts-only reports (POST /internal/muse/reports) to Cloud Monitoring as the
# gauges custom.googleapis.com/mw_resource_monitoring/muse. This is the one permission that needs: metric write for the
# command runtime identity only. No environment entry and no DEV change (Muse's routes are off in DEV).
resource "google_project_iam_member" "command_metric_writer" {
  count   = var.business_runtime_authorized ? 1 : 0
  project = var.application_project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.application["command"].email}"
}
