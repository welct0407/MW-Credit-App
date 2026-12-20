# R226 B11: the DEV Instagram photo bucket, the command identity's access and Muse's handoff switch. Synthetic values only;
# Muse's real email and subject go only in the private activation tfvars.
mock_provider "google" {
  mock_data "google_secret_manager_secret_version" {
    defaults = { secret_data = "{\"clientId\":\"synthetic\",\"clientSecret\":\"synthetic\"}" }
  }
}
mock_provider "google-beta" {}
override_resource {
  target          = google_service_account.command_runtime[0]
  override_during = plan
  values          = { email = "mw-credit-app-command-dev@clever-oasis-508610-n7.iam.gserviceaccount.com" }
}
override_resource {
  target = google_identity_platform_default_supported_idp_config.google
  values = { id = "projects/clever-oasis-508610-n7/defaultSupportedIdpConfigs/google.com", project = "clever-oasis-508610-n7", idp_id = "google.com", client_id = "synthetic", client_secret = "synthetic", enabled = true, deletion_policy = "ABANDON" }
}
variables {
  sql_ssd_import                 = false # mock providers cannot import
  github_repository_id           = "1408349602"
  command_infrastructure_enabled = true
  capability_policy_version      = "1"
  capability_policy_sha256       = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  command_image                  = "asia-southeast1-docker.pkg.dev/clever-oasis-508610-n7/mw-credit-app/api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
run "photo_bucket_private_and_command_only" {
  command = plan
  plan_options { target = [google_cloud_run_v2_service.command_api, google_storage_bucket.ig_photos, google_storage_bucket_iam_member.command_ig_photos] }
  assert {
    condition = (google_storage_bucket.ig_photos[0].name == "mw-credit-app-dev-ig-photos-737787224638" && google_storage_bucket.ig_photos[0].location == "ASIA-SOUTHEAST1"
      && google_storage_bucket.ig_photos[0].uniform_bucket_level_access && google_storage_bucket.ig_photos[0].public_access_prevention == "enforced" && !google_storage_bucket.ig_photos[0].force_destroy
      && !google_storage_bucket.ig_photos[0].versioning[0].enabled && google_storage_bucket.ig_photos[0].soft_delete_policy[0].retention_duration_seconds == 0
    && one(google_storage_bucket.ig_photos[0].lifecycle_rule[0].condition).age == 35 && one(google_storage_bucket.ig_photos[0].lifecycle_rule[0].action).type == "Delete")
    error_message = "The DEV photo bucket is private, unversioned, without soft delete, and deletes objects after 35 days."
  }
  assert {
    condition     = length(google_storage_bucket_iam_member.command_ig_photos) == 1 && google_storage_bucket_iam_member.command_ig_photos[0].role == "roles/storage.objectUser" && google_storage_bucket_iam_member.command_ig_photos[0].member == "serviceAccount:mw-credit-app-command-dev@clever-oasis-508610-n7.iam.gserviceaccount.com"
    error_message = "Only the DEV command identity holds the photo bucket."
  }
  assert {
    condition = (one([for e in google_cloud_run_v2_service.command_api[0].template[0].containers[0].env : e.value if e.name == "IG_PHOTO_BUCKET"]) == "mw-credit-app-dev-ig-photos-737787224638"
      && one([for e in google_cloud_run_v2_service.command_api[0].template[0].containers[0].env : e.value if e.name == "IG_PHOTO_PREFIX"]) == "ig-profile-photos/dev/"
    && alltrue([for e in google_cloud_run_v2_service.command_api[0].template[0].containers[0].env : !startswith(e.name, "MUSE_")]))
    error_message = "The command service always names the photo bucket and prefix; Muse's routes stay absent by default."
  }
}
run "muse_handoff_enabled" {
  command = plan
  plan_options { target = [google_cloud_run_v2_service.command_api] }
  variables {
    muse_handoff = { enabled = true, caller_email = "muse-synthetic@clever-oasis-508610-n7.iam.gserviceaccount.com", caller_subject = "100000000000000000001" }
  }
  assert {
    condition = (one([for e in google_cloud_run_v2_service.command_api[0].template[0].containers[0].env : e.value if e.name == "MUSE_HANDOFF_ENABLED"]) == "true"
      && one([for e in google_cloud_run_v2_service.command_api[0].template[0].containers[0].env : e.value if e.name == "MUSE_CALLER_EMAIL"]) == "muse-synthetic@clever-oasis-508610-n7.iam.gserviceaccount.com"
    && one([for e in google_cloud_run_v2_service.command_api[0].template[0].containers[0].env : e.value if e.name == "MUSE_CALLER_SUBJECT"]) == "100000000000000000001")
    error_message = "Enabled, the command service carries the switch and Muse's exact email and subject."
  }
}
run "muse_handoff_requires_identity" {
  command = plan
  plan_options { target = [google_cloud_run_v2_service.command_api] }
  variables {
    muse_handoff = { enabled = true, caller_email = null, caller_subject = null }
  }
  expect_failures = [google_cloud_run_v2_service.command_api]
}
run "muse_handoff_rejects_other_project" {
  command = plan
  plan_options { target = [google_cloud_run_v2_service.command_api] }
  variables {
    muse_handoff = { enabled = true, caller_email = "muse@other-project.iam.gserviceaccount.com", caller_subject = "1000" }
  }
  expect_failures = [var.muse_handoff]
}
