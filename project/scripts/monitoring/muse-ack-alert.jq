# R242 alert "Muse acknowledgments stopped": 1 when the job's last successful run (last_ok_at) is older than its limit:
# ack_detector 15 minutes, payment_ack 30. A job is armed only once Muse has reported it in the last 7 days; one that
# has never succeeded is measured from its first report. The values are epoch seconds, so the 1 800 s aligned maxima of
# the query are exact. Never reported: 0. Provider errors and truncation error.
if .error then error("Muse report query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  now as $now |
  [.timeSeries[]? | .metric.labels as $l | .points[]? | {job: $l.job, field: $l.field, v: (try (.value.int64Value | tonumber) catch null)} |
    select(.v != null and .v > 0 and .v <= $now + 120)] as $points |
  ({key: "ack_detector", name: "new payment check", limit: 900}, {key: "payment_ack", name: "acknowledgments", limit: 1800}) as $job |
  ([$points[] | select(.job == $job.key and .field == "reported_at") | .v] | min) as $first |
  ([$points[] | select(.job == $job.key and .field == "last_ok_at") | .v] | max) as $ok |
  {job: $job.name, value: (if ($ok // $first) != null and $now - ($ok // $first) > $job.limit then 1 else 0 end)}
end
