# R242: the metric-write permission behind Muse's reports. Inert by default; with the business runtime exactly one
# binding, for the command identity. Synthetic values only.
mock_provider "google" {}
mock_provider "google-beta" {}
override_resource {
  target          = google_service_account.application["command"]
  override_during = plan
  values          = { email = "mw-credit-app-command-prod@clever-oasis-508610-n7.iam.gserviceaccount.com", name = "projects/clever-oasis-508610-n7/serviceAccounts/mw-credit-app-command-prod@clever-oasis-508610-n7.iam.gserviceaccount.com" }
}
variables {
  sql_ssd_import             = false # mock providers cannot import
  application_project_id     = "clever-oasis-508610-n7"
  application_project_number = "737787224638"
  region                     = "asia-southeast1"
  hosting_site_id            = "synthetic-phase3-production"
}
run "default_has_no_metric_writer" {
  command = plan
  assert {
    condition     = length(google_project_iam_member.command_metric_writer) == 0
    error_message = "Without the business runtime the command identity holds no metric-write role."
  }
}
run "business_runtime_command_writes_metrics" {
  command = plan
  variables {
    foundation_authorized              = true
    runtime_authorized                 = true
    business_infrastructure_authorized = true
    business_runtime_authorized        = true
    owner_secret_version               = "1"
    foundation_image                   = "asia-southeast1-docker.pkg.dev/clever-oasis-508610-n7/mw-credit-app-prod/api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    business_image                     = "asia-southeast1-docker.pkg.dev/clever-oasis-508610-n7/mw-credit-app-prod/api@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    capability_policy_version          = "2"
    capability_policy_sha256           = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
    business_registered_creators       = ["postgres"]
  }
  assert {
    condition = (length(google_project_iam_member.command_metric_writer) == 1
      && google_project_iam_member.command_metric_writer[0].project == "clever-oasis-508610-n7"
      && google_project_iam_member.command_metric_writer[0].role == "roles/monitoring.metricWriter"
      && google_project_iam_member.command_metric_writer[0].member == "serviceAccount:mw-credit-app-command-prod@clever-oasis-508610-n7.iam.gserviceaccount.com"
    && length(google_project_iam_member.command_metric_writer[0].condition) == 0)
    error_message = "Exactly one unconditional metric-write binding, for the PROD command identity."
  }
  assert {
    condition     = alltrue([for e in google_cloud_run_v2_service.foundation["command"].template[0].containers[0].env : !startswith(e.name, "MUSE_")])
    error_message = "R242 adds no environment entry; Muse's routes stay off by default."
  }
}
