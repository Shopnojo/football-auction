-- Backfill catalogue league/team metadata from the most recent imported
-- competition record. This describes the latest record in the imported seasons,
-- not necessarily a player's real-world current club.
with league_strength(provider_league_id, league_name, strength) as (
  values
    (39::bigint, 'Premier League'::text, 90.8::numeric),
    (78::bigint, 'Bundesliga'::text, 86.4::numeric),
    (140::bigint, 'LaLiga'::text, 86.3::numeric),
    (135::bigint, 'Serie A'::text, 85.6::numeric),
    (61::bigint, 'Ligue 1'::text, 85.3::numeric),
    (71::bigint, 'Brazilian Serie A'::text, 84.0::numeric),
    (144::bigint, 'Belgian Pro League'::text, 82.6::numeric),
    (94::bigint, 'Liga Portugal'::text, 81.9::numeric),
    (128::bigint, 'Argentine Primera Division'::text, 81.6::numeric),
    (40::bigint, 'EFL Championship'::text, 81.2::numeric)
),
ranked_records as (
  select
    pcs.player_id,
    pcs.provider_team_id,
    pcs.team_name,
    pcs.provider_league_id,
    ls.league_name,
    ls.strength,
    row_number() over (
      partition by pcs.player_id
      order by pcs.season_year desc, ls.strength desc, pcs.provider_league_id asc, pcs.provider_team_id asc
    ) as rn
  from public.player_competition_stats pcs
  join league_strength ls using (provider_league_id)
)
update public.football_players fp
set
  current_team_provider_id = rr.provider_team_id,
  current_team_name = rr.team_name,
  current_league_provider_id = rr.provider_league_id,
  current_league_name = rr.league_name,
  current_league_strength = rr.strength,
  updated_at = now()
from ranked_records rr
where rr.player_id = fp.id
  and rr.rn = 1
  and fp.api_provider = 'api-football';
