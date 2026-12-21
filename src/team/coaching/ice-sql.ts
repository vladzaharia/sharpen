// A caller can pick the job UUID. Never let it double as a scheduled game
// identifier in a review, correction or replay card.
// All net clips on a sheet share one review. The provider's skater
// review keeps its own job key and its separate correction path.
export const iceReviewSql = `(CASE WHEN json_valid(j.request) AND j.request->>'$.goalieCamera' IS NOT NULL
  THEN 'ice-goalie-'||(j.request->>'$.cameraSession.id') ELSE 'ice-'||j.id END)`;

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

// A private upload has its own reservation on the listed clock. It must
// never qualify as the shared rink recording or a claimable sweater.
export const iceCameraSql = `(j.game_id IS NULL AND j.ends_at-j.starts_at BETWEEN 1 AND 10800
  AND (j.level,j.our_side,j.home_ref,j.fixture)=('own','home',json_array('local',j.team_id),json_array('goalie',j.id))
  AND CASE WHEN json_valid(j.request) THEN
    (json_type(j.request,'$.cameraSession.id'), length(j.request->>'$.cameraSession.id'),
      j.away_ref,j.starts_at,j.ends_at,j.kind,
      json_type(j.request,'$.cameraSession.venue'),json_type(j.request,'$.cameraSession.surface'),
      json_array_length(j.request,'$.feeds'),j.request->>'$.feeds[0].angle',j.request->>'$.feeds[0].id',
      j.request->>'$.assignment.expectedSide',json_array_length(j.request,'$.assignment.numbers'),
      json_type(j.request,'$.assignment.numbers[0].goalie'))
      = ('text',32,json_array('ice',j.request->>'$.cameraSession.id'),
         j.request->>'$.cameraSession.startsAt',j.request->>'$.cameraSession.endsAt',
         CASE j.request->>'$.cameraSession.kind' WHEN 'stick-puck' THEN 'practice' WHEN 'drop-in' THEN 'scrimmage' END,
         'text','text',1,'goalie',j.id,'home',1,'true')
    AND (j.request->>'$.cameraSession.id') NOT GLOB '*[^a-f0-9]*'
    AND (j.request->>'$.goalieCamera') IN ('player','gameday')
    AND json_type(j.request,'$.recording') IS NULL AND json_type(j.request,'$.sessionId') IS NULL
  ELSE 0 END)`;
