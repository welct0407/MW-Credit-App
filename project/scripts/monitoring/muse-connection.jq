# R242: Muse's Instagram connection. Connected is the newest `connected` value of any job (1 or 0), null when it is over an
# hour old. Last send error is the newest last_send_error:<CODE> sample in the window in words (__WORDS__; an unknown
# code reads "Other error") with its age, "None" when jobs reported and none carried an error, null (No report) without a
# report. Provider errors and truncation fail visibly.
def stamp: sub("[.][0-9]+Z$"; "Z") | fromdateiso8601;
def human: if . < 60 then "\(.) s" elif . < 3600 then "\(. / 60 | floor) min" elif . < 86400 then "\(. / 3600 | floor) h" else "\(. / 86400 | floor) d" end;
if .error then error("Monitoring query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  now as $now | __WORDS__ as $words |
  [.timeSeries[]? | .metric.labels as $l | .points[]? |
    {field: $l.field, t: (try (.interval.endTime | stamp) catch null), v: (try (.value.int64Value | tonumber) catch null)} |
    select(.t != null and .v != null and .t <= $now + 120)] as $points |
  ([$points[] | select(.field == "connected")] | max_by(.t)) as $c |
  ([$points[] | select(.field | startswith("last_send_error:"))] | max_by(.t)) as $e |
  {Connected: (if $c != null and $now - $c.t <= 3600 and ($c.v | IN(0, 1)) then $c.v else null end),
   "Last send error": (if $e != null then ($words[$e.field[16:]] // "Other error") + " · " + ([$now - $e.t, 0] | max | floor | human)
                       elif ($points | length) > 0 then "None" else null end)}
end
