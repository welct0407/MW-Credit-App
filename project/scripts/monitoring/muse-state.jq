# R242: Muse's overall state (Now) from its three borrower-facing jobs over the last 24 hours, as a state code. Per job:
# acknowledgments and new payment check (ack_detector) are Down when their last successful run is older than 30 and 15 minutes (the alert's
# limits), Degraded when only the newest run failed; daily amounts are Down when the newest run failed on its own
# Bangkok day and Degraded from midnight until today's first finished report; also Degraded when
# nothing was reported today by 12:45 (Asia/Bangkok). Partly done is Degraded; a running job counts by its run before.
# Overall the worst wins (Down, then Unknown when one of the three has no report in 24 hours, then Degraded); Paused
# only when all three are skipped or not live. No report from any of them is null (No report), never OK.
def stamp: sub("[.][0-9]+Z$"; "Z") | fromdateiso8601;
def day: (. + 25200) / 86400 | floor;
if .error then error("Monitoring query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  now as $now | ((($now + 25200) % 86400) / 60) as $minute |
  [.timeSeries[]? | .metric.labels as $l | .points[]? |
    {job: $l.job, field: $l.field, t: (try (.interval.endTime | stamp) catch null), v: (try (.value.int64Value | tonumber) catch null)} |
    select(.t != null and .v != null and .t <= $now + 120)] as $points |
  [({key: "payment_ack", limit: 1800}, {key: "ack_detector", limit: 900}, {key: "daily_amount"}) as $job |
    [$points[] | select(.job == $job.key)] as $own |
    ([$own[] | select(.field == "state")] | sort_by(.t)) as $states |
    (([$own[] | select(.field == "last_ok_at") | .v] | max) // ([$own[].t] | min)) as $ok |
    ([$states[] | select(.v != 4)] | last) as $run | $run.v as $v |
    if ($states | length) == 0 then null
    elif $job.limit then (if $now - $ok > $job.limit then 0 elif $v == 0 or $v == 2 then 2 elif $v == 3 then 3 else 1 end)
    elif $v == 0 then (if ($run.t | day) == ($now | day) then 0 else 2 end)
    elif $v == 2 or ($minute >= 765 and ($states | last | .t | day) < ($now | day)) then 2
    elif $v == 3 then 3 else 1 end] as $codes |
  {State: (if all($codes[]; . == null) then null
           elif any($codes[]; . == 0) then 0
           elif any($codes[]; . == null) then 4
           elif any($codes[]; . == 2) then 2
           elif all($codes[]; . == 3) then 3 else 1 end)}
end
