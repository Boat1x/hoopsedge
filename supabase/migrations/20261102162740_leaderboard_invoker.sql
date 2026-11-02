-- The leaderboard needs no elevated rights: RLS already limits a member to
-- their groups' members, profiles and bets. Run it as the caller.
alter function public.group_leaderboard(uuid) security invoker;
