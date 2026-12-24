# Messages one Instagram account sent through Muse in the last 24 hours (rolling, not the Bangkok day), as {Sends: n}, for
# Instagram's limit of 30 send calls per account. One job sends from each account, so the count comes from that job's
# running totals of the Bangkok day (UTC+7, no DST): today's newest total plus what yesterday's total grew by inside the
# window. A message that may have been sent (unconfirmed) counts. A growth is spread evenly over its run
# (duration_seconds): the daily amounts run sends for about 40 minutes and reports once, at its end. While a run is in
# progress (a start report, state 4, up to 2 hours old) the count is that of its start. null (No report) without a report in
# __FRESH__ seconds, never zero. Provider errors and truncation fail visibly.
def stamp: sub("[.][0-9]+Z$"; "Z") | fromdateiso8601;
def day: (. + 25200) / 86400 | floor;
if .error then error("Monitoring query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  now as $now |
  [.timeSeries[]? | .metric.labels as $l | .points[]? |
    {key: $l.field, t: (try (.interval.endTime | stamp) catch null), v: (try (.value.int64Value | tonumber) catch null)} |
    select(.t != null and .v != null and .v >= 0 and .t <= $now + 120)] as $points |
  ([$points[] | select(.key == "state")] | max_by(.t)) as $newest |
  if $newest == null or $now - $newest.t > __FRESH__ then {Sends: null}
  else
    (if $newest.v == 4 and $now - $newest.t <= 7200 then $newest.t else $now end) as $at |
    ($at - 86400) as $from |
    ([$points[] | select(.key == "duration_seconds") | {key: (.t | tostring), value: .v}] | from_entries) as $duration |
    [("sent", "unconfirmed") as $key |
      ([$points[] | select(.key == $key and .t <= $at)] | sort_by(.t)) as $p |
      ([$p[] | select((.t | day) == ($at | day)) | .v] | last // 0),
      (foreach ($p[] | select((.t | day) == ($from | day))) as $s ({v: 0};
        {v: $s.v, grown: ($s.v - .v), share: (($duration[$s.t | tostring] // 0) as $d |
          if $s.t <= $from then 0 elif $s.t - $d >= $from then 1 else ($s.t - $from) / $d end)};
        .grown * .share))] |
    {Sends: ([add // 0, 0] | max | . - 0.001 | ceil)}
  end
end
