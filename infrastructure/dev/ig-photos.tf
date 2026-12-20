# R226 B11: the Instagram profile photos of linked accounts (public.borrower_ig_accounts, V170), one private object per
# account under ig-profile-photos/dev/, served to the PWA by the command service only. Versioning and soft delete are off
# so a deleted photo is gone at once; the age-35 lifecycle rule backs the service's 30-day rule (an object is rewritten at
# least every 12 hours while Muse refreshes it). Only the command runtime identity holds the bucket; no public access,
# no signed URLs, no read-service binding.
locals {
  ig_photo_bucket = "mw-credit-app-dev-ig-photos-737787224638"
  ig_photo_prefix = "ig-profile-photos/dev/"
}
variable "muse_handoff" {
  description = "R226: Muse's handoff routes on the DEV command service (/internal/muse/). Off by default (404). Muse's existing service account email and subject go only in the private activation tfvars, never as defaults."
  type = object({
    enabled        = bool
    caller_email   = string
    caller_subject = string
  })
  default = { enabled = false, caller_email = null, caller_subject = null }
  validation {
    condition     = var.muse_handoff.caller_email == null || can(regex("^[a-z0-9-]+@clever-oasis-508610-n7\\.iam\\.gserviceaccount\\.com$", var.muse_handoff.caller_email))
    error_message = "Muse's caller must be a service account of this project."
  }
  validation {
    condition     = var.muse_handoff.caller_subject == null || can(regex("^[0-9]{21}$", var.muse_handoff.caller_subject))
    error_message = "Muse's caller subject is the service account's 21-digit unique id."
  }
}
resource "google_storage_bucket" "ig_photos" {
  count                       = var.command_infrastructure_enabled ? 1 : 0
  name                        = local.ig_photo_bucket
  location                    = "ASIA-SOUTHEAST1"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  versioning {
    enabled = false
  }
  soft_delete_policy {
    retention_duration_seconds = 0
  }
  lifecycle_rule {
    condition {
      age = 35
    }
    action {
      type = "Delete"
    }
  }
}
resource "google_storage_bucket_iam_member" "command_ig_photos" {
  count  = var.command_infrastructure_enabled ? 1 : 0
  bucket = google_storage_bucket.ig_photos[0].name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.command_runtime[0].email}"
}
