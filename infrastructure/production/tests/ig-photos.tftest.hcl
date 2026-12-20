# R226 B11: the PROD Instagram photo bucket and Muse's handoff switch. Inert by default (no bucket without the business
# runtime, Muse's routes off); synthetic values only.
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
run "default_has_no_photo_bucket" {
  command = plan
  assert {
    condition     = length(google_storage_bucket.ig_photos) == 0 && length(google_storage_bucket_iam_member.command_ig_photos) == 0
    error_message = "Without the business runtime there is no photo bucket or binding."
  }
}
run "business_runtime_photo_bucket_command_only" {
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
    condition = (google_storage_bucket.ig_photos[0].name == "mw-credit-app-prod-ig-photos-737787224638" && google_storage_bucket.ig_photos[0].location == "ASIA-SOUTHEAST1"
      && google_storage_bucket.ig_photos[0].uniform_bucket_level_access && google_storage_bucket.ig_photos[0].public_access_prevention == "enforced" && !google_storage_bucket.ig_photos[0].force_destroy
      && !google_storage_bucket.ig_photos[0].versioning[0].enabled && google_storage_bucket.ig_photos[0].soft_delete_policy[0].retention_duration_seconds == 0
    && one(google_storage_bucket.ig_photos[0].lifecycle_rule[0].condition).age == 35 && one(google_storage_bucket.ig_photos[0].lifecycle_rule[0].action).type == "Delete")
    error_message = "The PROD photo bucket is private, unversioned, without soft delete, and deletes objects after 35 days."
  }
  assert {
    condition     = google_storage_bucket_iam_member.command_ig_photos[0].role == "roles/storage.objectUser" && google_storage_bucket_iam_member.command_ig_photos[0].member == "serviceAccount:mw-credit-app-command-prod@clever-oasis-508610-n7.iam.gserviceaccount.com"
    error_message = "Only the PROD command identity holds the photo bucket."
  }
  assert {
    condition = (one([for e in google_cloud_run_v2_service.foundation["command"].template[0].containers[0].env : e.value if e.name == "IG_PHOTO_PREFIX"]) == "ig-profile-photos/prod/"
      && one([for e in google_cloud_run_v2_service.foundation["command"].template[0].containers[0].env : e.value if e.name == "IG_PHOTO_BUCKET"]) == "mw-credit-app-prod-ig-photos-737787224638"
      && alltrue([for e in google_cloud_run_v2_service.foundation["command"].template[0].containers[0].env : !startswith(e.name, "MUSE_")])
    && alltrue([for e in google_cloud_run_v2_service.foundation["read"].template[0].containers[0].env : !startswith(e.name, "IG_PHOTO_") && !startswith(e.name, "MUSE_")]))
    error_message = "Only the command service names the photo bucket; Muse's routes stay off by default."
  }
}
run "muse_handoff_requires_business_runtime" {
  command = plan
  variables {
    foundation_authorized = true
    runtime_authorized    = true
    owner_secret_version  = "1"
    foundation_image      = "asia-southeast1-docker.pkg.dev/clever-oasis-508610-n7/mw-credit-app-prod/api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    muse_handoff          = { enabled = true, caller_email = "muse-synthetic@clever-oasis-508610-n7.iam.gserviceaccount.com", caller_subject = "100000000000000000001" }
  }
  expect_failures = [google_cloud_run_v2_service.foundation]
}
run "muse_handoff_rejects_short_subject" {
  command = plan
  variables {
    muse_handoff = { enabled = false, caller_email = null, caller_subject = "12345" }
  }
  expect_failures = [var.muse_handoff]
}
