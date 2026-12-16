-- Phone-only landing page preview in the CRM updates channel, and a
-- longer wait so an embedded HighLevel form is in the picture.
--
-- HighLevel form iframes (api.leadconnectorhq.com/widget/form/<id>) paint
-- 3-6 seconds after the page load event. networkidle never settles on
-- those pages, so a shot taken then is a blank white box. Microlink is
-- told waitUntil=load and waitForTimeout=8000. The channel post includes
-- the phone picture only.
--
-- This replaces public.landing_page_shot and public.landing_page_channel_note
-- in place. It does not recreate the trigger, write rows, or change who
-- can run the functions. security definer, search_path = '', the
-- slack_posted_url dedup, the team_digests log, and the error handling
-- stay as they are. Running it again is safe. Create or replace keeps
-- privileges already on the functions; the revoke lines take execute
-- away from the browser roles.
--
-- Run this whole file in the SQL editor. The two functions are the same
-- text as in supabase/slack-page-and-optimize.sql.

-- Microlink returns the picture at this address. Slack fetches it.
-- waitUntil=load&waitForTimeout=8000 lets an embedded HighLevel form
-- paint after the load event. No key. Longer than 2000 characters is
-- not returned.
create or replace function public.landing_page_shot(p_url text, p_mobile boolean) returns text
language plpgsql immutable set search_path = '' as $$
declare
  live text;
  shot text;
begin
  live := public.channel_public_https(p_url);
  if live is null then
    return null;
  end if;
  shot := 'https://api.microlink.io/?url=' || public.channel_url_encode(live)
    || '&screenshot=true&meta=false&embed=screenshot.url&'
    || case when p_mobile
      then 'viewport.width=390&viewport.height=844&viewport.isMobile=true'
      else 'viewport.width=1280&viewport.height=800'
    end
    || '&waitUntil=load&waitForTimeout=8000';
  if length(shot) > 2000 then
    return null;
  end if;
  return shot;
end $$;

revoke all on function public.landing_page_shot(text, boolean) from public, anon, authenticated;

create or replace function public.landing_page_channel_note() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_key text;
  v_posted text;
  v_who_raw text;
  v_client_raw text;
  v_page_raw text;
  v_who text;
  v_client text;
  v_page text;
  v_offer text;
  v_offer_raw text;
  v_line text;
  v_text text;
  v_subj text;
  v_desktop text;
  v_phone text;
  v_blocks jsonb;
  v_body jsonb;
  hook text;
  posted boolean := false;
  why text;
  rid bigint;
  v_verb text;
begin
  begin
    v_url := public.channel_live_url(new.url);
    if v_url is null then
      return new;
    end if;
    v_key := public.channel_url_key(v_url);
    if v_key = '' then
      return new;
    end if;

    -- A new page posts. An edit posts when the link changes, or when the
    -- page is marked primary and that link has not been posted yet.
    if tg_op = 'UPDATE' then
      if public.channel_url_key(old.url) = v_key
         and not (new.is_primary is true and old.is_primary is not true) then
        return new;
      end if;
    end if;

    v_posted := public.channel_url_key(new.slack_posted_url);
    if v_posted <> '' and v_posted = v_key then
      return new;
    end if;

    v_subj := 'page:' || new.id::text || ':' || md5(v_key);
    if exists (select 1 from public.team_digests d where d.kind = 'page' and d.subject = v_subj) then
      return new;
    end if;

    select c.name into v_client_raw from public.clients c where c.id = new.client_id;
    v_who_raw := left(coalesce(nullif(public.channel_words(new.added_by), ''), 'Someone'), 80);
    v_client_raw := left(coalesce(nullif(public.channel_words(v_client_raw), ''), 'A client'), 120);
    v_page_raw := left(coalesce(nullif(public.channel_words(new.label), ''), 'Landing page'), 120);
    v_who := public.channel_plain(v_who_raw);
    v_client := public.channel_plain(v_client_raw);
    v_page := public.channel_plain(v_page_raw);
    v_verb := case when tg_op = 'INSERT' then 'added' else 'published' end;

    v_offer_raw := public.channel_offer(new.offer);
    if v_offer_raw is null then
      begin
        v_offer_raw := public.landing_page_offer_from_html(public.landing_page_read_html(v_url));
      exception when others then
        v_offer_raw := null;
      end;
    end if;
    v_offer := case when v_offer_raw is null then null else public.channel_plain(v_offer_raw) end;

    v_line := ':page_facing_up: *' || v_who || '* ' || v_verb || ' *' || v_page || '* for *' || v_client || '*'
      || case when v_offer is null then '' else chr(10) || v_offer end
      || chr(10) || '<' || v_url || '|View page>';
    if length(v_line) > 3000 then
      v_line := left(v_line, 3000);
    end if;
    v_text := v_who_raw || ' ' || v_verb || ' a landing page for ' || v_client_raw || ': ' || v_page_raw
      || case when v_offer_raw is null then '' else '. ' || v_offer_raw end
      || ' ' || v_url;

    -- Phone picture only. The desktop address stays on the digest row.
    -- landing_page_shot appends waitUntil=load&waitForTimeout=8000 so an
    -- embedded HighLevel form is on screen before Microlink takes the picture.
    v_desktop := public.landing_page_shot(v_url, false);
    v_phone := public.landing_page_shot(v_url, true);
    v_blocks := jsonb_build_array(jsonb_build_object(
      'type', 'section',
      'text', jsonb_build_object('type', 'mrkdwn', 'text', v_line)
    ));
    if v_phone is not null then
      v_blocks := v_blocks || jsonb_build_array(jsonb_build_object(
        'type', 'image',
        'image_url', v_phone,
        'alt_text', left(v_page_raw || ' on a phone', 2000),
        'title', jsonb_build_object('type', 'plain_text', 'text', 'Phone', 'emoji', false)
      ));
    end if;
    v_body := jsonb_build_object('text', v_text, 'blocks', v_blocks, 'unfurl_links', false, 'unfurl_media', false);

    hook := public.slack_webhook();
    if hook is null or btrim(hook) = '' then
      why := 'Slack is not connected';
    else
      begin
        select net.http_post(
          url := hook,
          headers := '{"Content-Type":"application/json"}'::jsonb,
          body := v_body,
          timeout_milliseconds := 30000
        ) into rid;
        posted := true;
      exception when others then
        why := sqlerrm;
      end;
    end if;

    begin
      update public.landing_pages
      set slack_posted_url = v_url,
          offer = case
            when nullif(btrim(offer), '') is null and v_offer_raw is not null then v_offer_raw
            else offer
          end
      where id = new.id;
    exception when others then
      null;
    end;

    begin
      insert into public.team_digests (day, kind, status, reason, slack_status, subject, model)
      values (
        (now() at time zone 'America/New_York')::date,
        'page',
        case when posted then 'sent' when why = 'Slack is not connected' then 'ready' else 'failed' end,
        why,
        case when posted then 'sent' when why = 'Slack is not connected' then 'off' else 'failed' end,
        v_subj,
        jsonb_build_object(
          'text', v_text,
          'client_id', new.client_id,
          'page_id', new.id,
          'url', v_url,
          'offer', v_offer_raw,
          'by', nullif(btrim(new.added_by), ''),
          'desktop', v_desktop,
          'phone', v_phone
        )
      );
    exception when others then
      null;
    end;
  exception when others then
    null;
  end;

  return new;
end $$;

revoke all on function public.landing_page_channel_note() from public, anon, authenticated;
