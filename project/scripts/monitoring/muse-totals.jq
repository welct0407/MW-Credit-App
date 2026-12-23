# R242: figures of Muse's reports (POST /internal/muse/reports) as one row. __FIELDS__ is a list of
# {label, jobs, keys, newest?, fresh?, idle?}. Muse reports running totals of the Bangkok day (UTC+7, no DST), so a
# figure counts only while its newest sample is of today: the sum of today's newest sample of each job and key. newest:
# take the single newest sample instead of the sum (the same figure from several jobs). fresh: a current state, not a day
# total, valid for that many seconds. idle: the job runs at fixed times, so before its first report of the day the
# figure is -1 (None today) when an older one is in the window. Anything else is null (No report), never zero.
# Provider errors and truncation fail visibly.
def stamp: sub("[.][0-9]+Z$"; "Z") | fromdateiso8601;
def day: (. + 25200) / 86400 | floor;
if .error then error("Monitoring query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  now as $now |
  [.timeSeries[]? | .metric.labels as $l | .points[]? |
    {job: $l.job, key: $l.field, t: (try (.interval.endTime | stamp) catch null), v: (try (.value.int64Value | tonumber) catch null)} |
    select(.t != null and .v != null and .v >= 0 and .t <= $now + 120)] as $points |
  [__FIELDS__[] as $f |
    ([$points[] | select((.job as $j | any($f.jobs[]; . == $j)) and (.key as $k | any($f.keys[]; . == $k)))] |
      if $f.newest then [max_by(.t) // empty] else group_by([.job, .key]) | map(max_by(.t)) end) as $samples |
    [$samples[] | select(if $f.fresh then $now - .t <= $f.fresh else (.t | day) == ($now | day) end) | .v] as $current |
    {key: $f.label, value: (if ($current | length) > 0 then ($current | add) elif $f.idle and ($samples | length) > 0 then -1 else null end)}] |
  from_entries
end
