-- The client's Content tab: their videos AND their images, to post themselves.
--
-- "Make the client facing videos tab Content, and also have all the statics
-- there. We want them to easily be able to post all videos and statics
-- organically as well" (2026-11-30). docs/client-videos.md.
--
-- The tab keeps its address (/videos/<token>, so links already sent keep
-- working) and its one read, client_videos_load. This file is the whole
-- definition of that function from now on; it replaces the one in
-- client-videos.sql and adds two things:
--
--   statics   Every static the CRM published for the client, one entry per
--             ad (the stamp ties its sizes together): the name, the day it
--             first went out, the caption we wrote for it, and its image
--             files in the client-files bucket (feed, square, story). Only
--             published ones: a draft nobody sent is not shown to a client.
--   caption   On a video the CRM published, the words written for it
--             (ad_videos.copy), so the client can paste them under the post.
--
-- Token-gated as before: the token in the link is the credential, the
-- function runs as definer, and it returns the client's name and the two
-- lists, nothing else. Storage paths are public-bucket paths. Newest first.
--
-- Run this whole file in the SQL editor. Safe to re-run.

create or replace function client_videos_load(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select id, name
    from clients
    where dashboard_token = p_token and length(p_token) >= 20 and archived = false
    limit 1
  ),
  crm as (
    select p.ad_id, p.ad_name, p.created_at as published_at, p.video_id, p.status,
      v.storage_path, v.file_name, v.thumb_url, v.duration_seconds, v.width, v.height, v.caption
    from published_ads p
    left join lateral (
      select storage_path, file_name, thumb_url, duration_seconds, width, height, nullif(btrim(a.copy->>'primary_text'), '') as caption
      from ad_videos a
      where a.client_id = p.client_id and p.video_id is not null and a.meta_video_id = p.video_id
      order by a.created_at desc
      limit 1
    ) v on true
    where p.client_id = (select id from c) and (p.video_id is not null or p.size_key is null)
  ),
  synced as (
    select ad_id, max(ad_name) as ad_name, min(date)::timestamptz as published_at
    from ad_daily
    where client_id = (select id from c) and video_plays > 0
      and ad_id is not null and ad_id not in (select ad_id from published_ads where client_id = (select id from c) and ad_id is not null)
    group by ad_id
  ),
  rows_ as (
    select jsonb_build_object(
      'ad_id', ad_id, 'name', ad_name, 'published_at', published_at, 'source', 'crm', 'video_id', video_id, 'status', status,
      'storage_path', storage_path, 'file_name', file_name, 'thumb', thumb_url,
      'duration_seconds', duration_seconds, 'width', width, 'height', height, 'caption', caption
    ) as row, published_at
    from crm
    union all
    select jsonb_build_object('ad_id', ad_id, 'name', ad_name, 'published_at', published_at, 'source', 'synced') as row, published_at
    from synced
  ),
  -- One row per published static: the same image often goes out in several
  -- ad sets, and the client wants the picture once.
  live as (
    select p.stamp, min(p.created_at) as published_at, (array_agg(p.ad_name order by p.created_at))[1] as ad_name
    from published_ads p
    where p.client_id = (select id from c) and p.size_key is not null and p.stamp is not null
    group by p.stamp
  ),
  statics as (
    select jsonb_build_object(
      'stamp', l.stamp,
      'name', coalesce(nullif(btrim(s.hook), ''), l.ad_name),
      'ad_name', l.ad_name,
      'published_at', l.published_at,
      'caption', nullif(btrim(s.primary_text), ''),
      'files', f.files
    ) as row, l.published_at
    from live l
    left join saved_ads s on s.client_id = (select id from c) and s.stamp = l.stamp
    join lateral (
      select jsonb_agg(jsonb_build_object('size', substring(cf.storage_path from '-([a-z]+)[.]png$'), 'path', cf.storage_path) order by cf.storage_path) as files
      from client_files cf
      where cf.client_id = (select id from c)
        and cf.storage_path like 'ads/' || (select id from c)::text || '/' || l.stamp || '-%'
    ) f on f.files is not null
  )
  select case when (select id from c) is null then null else jsonb_build_object(
    'client', (select jsonb_build_object('name', name) from c),
    'generated_at', now(),
    'videos', coalesce((select jsonb_agg(row order by published_at desc nulls last) from rows_), '[]'::jsonb),
    'statics', coalesce((select jsonb_agg(row order by published_at desc nulls last) from statics), '[]'::jsonb)
  ) end;
$$;
revoke all on function client_videos_load(text) from public;
grant execute on function client_videos_load(text) to anon, authenticated;
