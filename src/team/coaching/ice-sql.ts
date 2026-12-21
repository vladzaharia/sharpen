// A caller can pick the job UUID. Never let it double as a scheduled game
// identifier in a review, correction or replay card.
export const iceReviewSql = "'ice-'||j.id";

// Valid only on a server-issued receipt. This snapshot outlives the short
// listing window and is never treated as a scheduled or competitive game.
export const iceFixtureSql = `(j.game_id IS NULL AND j.ends_at-j.starts_at BETWEEN 1 AND 10800
  AND (j.level, j.our_side, j.home_ref) = ('own','home',json_array('local',j.team_id))
  AND CASE WHEN json_valid(j.request) AND json_valid(j.fixture) THEN
    (json_type(j.request,'$.sessionId'), length(json_extract(j.request,'$.sessionId')),
      j.away_ref,json_extract(j.fixture,'$[0]'),j.starts_at,j.ends_at,j.kind,
      json_extract(j.request,'$.recording.view'),json_type(j.request,'$.recording.venue'),
      json_type(j.request,'$.recording.surface'),json_extract(j.request,'$.assignment.expectedSide'),
      json_type(j.request,'$.feeds'),json_array_length(j.request,'$.feeds'))
      = ('text',32,json_array('ice',json_extract(j.request,'$.sessionId')),j.away_ref,
         json_extract(j.request,'$.sessionStart'),json_extract(j.request,'$.sessionEnd'),
         CASE json_extract(j.request,'$.sessionKind')
           WHEN 'stick-puck' THEN 'practice' WHEN 'drop-in' THEN 'scrimmage' END,
         'pano','text','text','home','array',0)
    AND json_extract(j.request,'$.sessionId') NOT GLOB '*[^a-f0-9]*'
  ELSE 0 END)`;
