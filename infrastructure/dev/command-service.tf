variable "command_image" {
  description = "Tested immutable image digest for the separate owner-authenticated DEV command service."
  type        = string
  default     = null
  nullable    = true
  validation {
    condition     = var.command_image == null ? true : can(regex("^asia-southeast1-docker[.]pkg[.]dev/clever-oasis-508610-n7/mw-credit-app/api@sha256:[a-f0-9]{64}$", var.command_image))
    error_message = "Pin an immutable digest in the existing DEV artifact repository."
  }
}
variable "review_app_enabled" {
  description = "R202: the Review page routes on the DEV command service (V158). Off by default; the routes answer 404 while off."
  type        = bool
  default     = false
}
resource "google_cloud_run_v2_service" "command_api" {
  count                = var.command_image == null ? 0 : 1
  name                 = "mw-credit-app-command-dev"
  location             = local.region
  deletion_protection  = true
  ingress              = "INGRESS_TRAFFIC_ALL"
  invoker_iam_disabled = true
  lifecycle {
    # R225: in DEV the app's Review routes need only review_app_enabled (the handler gates them on REVIEW_APP_ENABLED
    # alone; there is no DEV agent), so DEV no longer requires agent_receipt_api with it. The agent's review routes stay
    # off (404 without the receipt policy). PROD keeps the rule in infrastructure/production.
    precondition {
      condition     = !var.agent_receipt_api.enabled || (var.agent_receipt_api.policy_infrastructure_enabled && var.agent_receipt_api.policy_version != null)
      error_message = "Machine receipt API requires its reviewed DEV policy container and numeric secret version."
    }
    precondition {
      condition     = !var.workers.command_dispatch_enabled || (var.workers.enabled && var.workers.image != null && var.workers.command_notification_enabled)
      error_message = "Direct dispatch requires the reviewed worker image and owner-only command enrollment."
    }
    precondition {
      condition     = !var.workers.command_notification_enabled || (var.workers.enabled && var.workers.web_push_public_key != null)
      error_message = "Owner enrollment requires the enrolled workers and the reviewed public key."
    }
    precondition {
      condition     = !var.muse_handoff.enabled || (var.muse_handoff.caller_email != null && var.muse_handoff.caller_subject != null)
      error_message = "R226: Muse's handoff routes need Muse's service account email and subject (private activation tfvars)."
    }
    precondition {
      condition     = var.command_infrastructure_enabled && var.capability_policy_version != null && var.capability_policy_sha256 != null
      error_message = "Command runtime requires its separate identity and the reviewed numeric DEV capability policy pin and evidence hash."
    }
  }
  template {
    service_account = google_service_account.command_runtime[0].email
    # R077: receipt recognition (recognizer 42 s < route 45 s < 55 s < PWA 60 s).
    timeout                          = "55s"
    max_instance_request_concurrency = 5
    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }
    # R075: private-range egress to the VM receipt recognizer only; Google APIs,
    # Cloud SQL and the internet keep the default Cloud Run path.
    dynamic "vpc_access" {
      for_each = var.receipt_recognizer.enabled ? [local.receipt_recognizer_egress] : []
      content {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = vpc_access.value.network
          subnetwork = vpc_access.value.subnetwork
        }
      }
    }
    containers {
      image   = var.command_image
      command = ["node"]
      args    = ["services/production/business-server.mjs"]
      resources {
        limits = { cpu = "1", memory = "512Mi" }
        # R107: request-based CPU (billed only while serving); the post-commit wake no longer relies on CPU after the response.
        cpu_idle          = true
        startup_cpu_boost = true
      }
      dynamic "env" {
        for_each = merge(local.business_env, {
          FOUNDATION_ROLE                = "command"
          DB_USER                        = google_sql_user.command_runtime_ssd[0].name
          RUNTIME_SERVICE_ACCOUNT        = google_service_account.command_runtime[0].email
          DEV_RECEIPTS                   = "enabled"
          RECEIPT_BUCKET                 = local.bucket
          RECEIPT_SQL_PREFIX             = "manual-receipts/dev/pwa/"
          RECEIPT_OBJECT_PREFIX          = "appsheet/data/MW_OLTP_DEV_20260919_578763613/manual_receipts/dev/pwa/"
          RECEIPT_COMPATIBILITY_EVIDENCE = "r052-4f:receipt-compatibility-4f.json:generated-png-appsheet-render"
          IG_PHOTO_BUCKET                = local.ig_photo_bucket
          IG_PHOTO_PREFIX                = local.ig_photo_prefix
          }, var.muse_handoff.enabled ? {
          MUSE_HANDOFF_ENABLED = "true"
          MUSE_CALLER_EMAIL    = var.muse_handoff.caller_email
          MUSE_CALLER_SUBJECT  = var.muse_handoff.caller_subject
          } : {}, var.workers.command_notification_enabled ? {
          PWA_NOTIFICATIONS   = "enabled"
          WEB_PUSH_PUBLIC_KEY = var.workers.web_push_public_key
          } : {}, var.workers.command_dispatch_enabled ? {
          NOTIFICATION_DISPATCH_ENABLED  = "true"
          NOTIFICATION_DISPATCH_URL      = "https://mw-credit-app-notify-dev-737787224638.asia-southeast1.run.app/internal/dispatch"
          NOTIFICATION_DISPATCH_AUDIENCE = "https://mw-credit-app-notify-dev-737787224638.asia-southeast1.run.app"
          } : {}, var.agent_receipt_api.enabled ? {
          AGENT_RECEIPT_API_ENABLED           = "true"
          AGENT_RECEIPT_POLICY_SECRET_VERSION = "projects/${local.project}/secrets/mw-credit-app-dev-agent-receipt-policy/versions/${var.agent_receipt_api.policy_version == null ? "UNBOUND" : var.agent_receipt_api.policy_version}"
          } : {}, var.review_app_enabled ? {
          REVIEW_APP_ENABLED = "true"
          } : {}, var.receipt_recognizer.enabled ? {
          DEV_RECEIPT_RECOGNITION     = var.receipt_recognizer.activation
          DEV_RECEIPT_RECOGNITION_URL = local.receipt_recognizer_url
        } : {})
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name = "DEV_CAPABILITY_POLICY_JSON"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.capability_policy.secret_id
            version = var.capability_policy_version
          }
        }
      }
      dynamic "env" {
        for_each = var.agent_receipt_api.enabled ? [var.agent_receipt_api.policy_version] : []
        content {
          name = "AGENT_RECEIPT_POLICY_JSON"
          value_source {
            secret_key_ref {
              secret  = "mw-credit-app-dev-agent-receipt-policy"
              version = env.value
            }
          }
        }
      }
      dynamic "env" {
        for_each = var.native_receipt_catalog_secret_version == null ? [] : [var.native_receipt_catalog_secret_version]
        content {
          name = "RECEIPT_NATIVE_CATALOG_JSON"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.native_receipt_catalog[0].secret_id
              version = env.value
            }
          }
        }
      }
      startup_probe {
        http_get {
          path = "/health"
          port = 8080
        }
        initial_delay_seconds = 1
        period_seconds        = 3
        failure_threshold     = 20
      }
    }
  }
  depends_on = [google_project_iam_member.command_sql, google_project_iam_member.command_auth_user, google_secret_manager_secret_iam_member.command_capability_policy, google_secret_manager_secret_iam_member.command_native_receipt_catalog, google_storage_bucket_iam_member.command_receipts, google_secret_manager_secret_iam_member.command_agent_receipt_policy, google_storage_bucket_iam_member.command_ig_photos]
}
# ALL-ARCH-01: DEV commands run the shared business runtime with the DEV capability policy.
# Browser business routes use Firebase auth plus policy membership; no shared/public bucket or
# organization policy changes. Review this service-specific invocation boundary.
output "command_api_url" { value = try(google_cloud_run_v2_service.command_api[0].uri, null) }

