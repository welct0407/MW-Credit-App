# R242 alert "Muse job missed", one row per job, all in Asia/Bangkok (UTC+7, no DST). Interval jobs: group_monitor's last
# successful run older than 30 minutes; group_alerts older than 15 minutes (Muse delivers the agent's group alerts and
# reports "failed" while one waits too long); pin_mismatch older than 3 hours, checked from 13:00 to 24:00 only (it runs
# from 10:00). Armed once any report exists in the last 7 days; one that never succeeded is measured from its first report.
# Fixed-time jobs: no successful run today after 07:00 (ig_photo_sync), 22:30 (ack_unverified_list) or 23:45
# (evening_close, which runs at 23:30).
# Armed once a report from before today exists, so the set-up day is silent. The values are epoch seconds, so the 1 800 s
# aligned maxima of the query are exact. Never reported: 0. Provider errors and truncation error.
def day: (. + 25200) / 86400 | floor;
if .error then error("Muse report query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  now as $now | ($now | day) as $today | ((($now + 25200) % 86400) / 60) as $minute |
  [.timeSeries[]? | .metric.labels as $l | .points[]? | {job: $l.job, field: $l.field, v: (try (.value.int64Value | tonumber) catch null)} |
    select(.v != null and .v > 0 and .v <= $now + 120)] as $points |
  ({key: "group_monitor", name: "group monitor", from: 0, limit: 1800},
   {key: "group_alerts", name: "group alerts", from: 0, limit: 900},
   {key: "pin_mismatch", name: "amount check", from: 780, limit: 10800},
   {key: "ig_photo_sync", name: "profile sync", from: 420},
   {key: "evening_close", name: "evening close", from: 1425},
   {key: "ack_unverified_list", name: "unverified list", from: 1350}) as $job |
  [$points[] | select(.job == $job.key and .field == "reported_at") | .v] as $reports |
  ([$points[] | select(.job == $job.key and .field == "last_ok_at") | .v] | max) as $ok |
  (if $job.limit then ($ok // ($reports | min)) as $last | $last != null and $now - $last > $job.limit
   else any($reports[]; day < $today) and ($ok == null or ($ok | day) < $today) end) as $missed |
  {job: $job.name, value: (if $minute >= $job.from and $missed then 1 else 0 end)}
end
