# R242 alert "Muse message failed or unconfirmed": 1 when failed + unconfirmed rose within the last 60 minutes, one row
# per job. The counts are Muse's running totals of the Bangkok day, so a rise is taken inside one day only: the day's
# newest total against the lowest total since 60 minutes ago (0 when the day had no report yet then). Yesterday is judged
# too while its last report is at most 60 minutes old, so a failure just before midnight still pages. A field left out
# of one report keeps its last value of the day. Never reported, or nothing new: 0. Provider errors and truncation error.
def stamp: sub("[.][0-9]+Z$"; "Z") | fromdateiso8601;
def day: (. + 25200) / 86400 | floor;
if .error then error("Muse report query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  now as $now |
  [.timeSeries[]? | .metric.labels as $l | .points[]? |
    {job: $l.job, field: $l.field, t: (try (.interval.endTime | stamp) catch null), v: (try (.value.int64Value | tonumber) catch null)} |
    select(.t != null and .v != null and .v >= 0 and .t <= $now + 120 and (.field | IN("failed", "unconfirmed")))] as $points |
  {payment_ack: "acknowledgments", daily_amount: "daily amounts"} | to_entries[] | . as $job |
  ([$points[] | select(.job == $job.key)] | group_by(.t | day) | map(
    . as $day |
    [[$day[].t] | unique[] | . as $t |
      {t: $t, v: ([("failed", "unconfirmed") as $f | [$day[] | select(.field == $f and .t <= $t)] | (max_by(.t) | .v) // 0] | add)}] |
    last as $newest |
    ((map(select(.t <= $now - 3600)) | last | .v) // 0) as $before |
    ($newest.t > $now - 3600 and $newest.v > ([$before, (.[] | select(.t > $now - 3600) | .v)] | min))) | any) as $rose |
  {job: $job.value, value: (if $rose then 1 else 0 end)}
end
