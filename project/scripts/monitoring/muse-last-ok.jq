# R242: age in seconds of a Muse job's newest successful run (last_ok_at, epoch seconds) as __LABEL__; null without one
# (No report). Provider errors and truncation fail visibly.
if .error then error("Monitoring query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  ([.timeSeries[]? | select(.metric.labels.field == "last_ok_at") | .points[]? | (try (.value.int64Value | tonumber) catch null) | select(. != null and . > 0 and . <= now + 120)] | max) as $ok |
  {"__LABEL__": (if $ok == null then null else ([now - $ok, 0] | max | floor) end)}
end
