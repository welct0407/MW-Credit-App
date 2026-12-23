# R242 alert "Muse daily amounts incomplete", one row per problem, all in Asia/Bangkok (UTC+7, no DST): the main run not
# started by 12:45; started but not finished by 13:30; no final run finished by 20:15; or borrowers not reached in the
# day's newest count. Armed only once a daily_amount report from before today exists in the last 7 days, so the set-up day
# is silent. Everything starts at 0 again at midnight. Raw points (a few runs a day): `unreached` must be the newest
# count, not a maximum. Provider errors and truncation error.
def stamp: sub("[.][0-9]+Z$"; "Z") | fromdateiso8601;
def day: (. + 25200) / 86400 | floor;
if .error then error("Muse report query failed")
elif .nextPageToken then error("Muse report response truncated")
else
  now as $now | ($now | day) as $today | ((($now + 25200) % 86400) / 60) as $minute |
  [.timeSeries[]? | .metric.labels as $l | select($l.job == "daily_amount") | .points[]? |
    {field: $l.field, t: (try (.interval.endTime | stamp) catch null), v: (try (.value.int64Value | tonumber) catch null)} |
    select(.t != null and .v != null and .t <= $now + 120)] as $points |
  any($points[]; .field == "reported_at" and (.v | day) < $today) as $armed |
  (def today($field): any($points[]; .field == $field and (.v | day) == $today);
   today("main_started_at") as $started | today("main_done_at") as $done | today("final_done_at") as $final |
   ([$points[] | select(.field == "unreached" and (.t | day) == $today)] | max_by(.t) | .v // 0) as $unreached |
   {problem: "main run not started by 12:45", bad: ($minute >= 765 and ($started or $done | not))},
   {problem: "main run not finished by 13:30", bad: ($minute >= 810 and $started and ($done | not))},
   {problem: "no final run by 20:15", bad: ($minute >= 1215 and ($final | not))},
   {problem: "borrowers not reached", bad: ($unreached > 0)}) |
  {problem, value: (if $armed and .bad then 1 else 0 end)}
end
