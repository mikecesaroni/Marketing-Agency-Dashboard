// Self-check for swap_ad_lead_form, duplicate_ad, ad_media, update_ad_copy
// and update_ad_cta.
// Run: node scripts/check-ad-lead-form-swap.mjs
//
// The swap keeps every creative field except the lead form id. A form on
// another Page, or one that is not ACTIVE, is refused. A button that is not
// a lead form is refused. dry_run writes nothing. duplicate_ad defaults to
// PAUSED. The undo log records the old creative. An ad outside the client's
// account is refused. ad_media reads and does not write. A copy can change
// ad set and destination. A target ad set in another account, or with the
// wrong optimisation, is refused.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { planAdDescription } from '../supabase/functions/_shared/adDescription.js'
import { planCreativeToLeadForm, planCreativeToWebsite } from '../supabase/functions/_shared/adCopyDestination.js'
import { planAdCopy, planAdCta, readCopyAsk } from '../supabase/functions/_shared/adCopyEdit.js'
import { planAdLeadForm, planCopiedCreative } from '../supabase/functions/_shared/adLeadFormSwap.js'
import { createBotDoorHandler } from '../supabase/functions/bot-door/handler.js'
import { undoOf } from '../src/lib/bots.js'

let failures = 0
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`)
}
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

const OLD_FORM = '1165523702720582'
const NEW_FORM = '1134812489606022'
const PAGE = '555001'
const OTHER_PAGE = '555002'

const imageCreative = {
  id: 'cr-image',
  name: 'Hometown image',
  object_story_spec: {
    page_id: PAGE,
    instagram_user_id: 'ig1',
    link_data: {
      link: 'https://fb.me/',
      message: 'Primary stays',
      name: 'Headline stays',
      description: 'Desc stays',
      image_hash: 'imghash',
      picture: 'https://cdn.example/pic.jpg?access_token=SECRET',
      call_to_action: { type: 'GET_QUOTE', value: { lead_gen_form_id: OLD_FORM, link: 'https://fb.me/' } },
    },
  },
  degrees_of_freedom_spec: {
    creative_features_spec: {
      image_touchups: { enroll_status: 'OPT_OUT' },
      standard_enhancements: { enroll_status: 'OPT_OUT' },
    },
  },
}

const videoCreative = {
  id: 'cr-video',
  name: 'Hometown video',
  object_story_spec: {
    page_id: PAGE,
    video_data: {
      video_id: '1803308117578511',
      message: 'Video primary',
      title: 'Video headline',
      image_url: 'https://thumb.example/t.jpg',
      call_to_action: { type: 'GET_QUOTE', value: { lead_gen_form_id: OLD_FORM } },
    },
  },
}

const feedCreative = {
  id: 'cr-feed',
  object_story_spec: { page_id: PAGE },
  asset_feed_spec: {
    optimization_type: 'PLACEMENT',
    images: [{ hash: 'feedhash', url: 'https://cdn.example/feed.jpg?access_token=SECRET', adlabels: [{ id: '1', name: 'img_feed' }] }],
    bodies: [{ text: 'Feed primary', adlabels: [{ name: 'body' }] }],
    titles: [{ text: 'Feed headline', adlabels: [{ name: 'title' }] }],
    descriptions: [{ text: 'Feed desc', adlabels: [{ name: 'desc' }] }],
    call_to_action_types: ['GET_QUOTE'],
    call_to_actions: [{ type: 'GET_QUOTE', value: { lead_gen_form_id: OLD_FORM } }],
    link_urls: [{ website_url: 'https://fb.me/' }],
  },
}

const websiteCreative = {
  id: 'cr-web',
  object_story_spec: {
    page_id: PAGE,
    link_data: {
      link: 'https://hometown.example/quote',
      message: 'Visit us',
      image_hash: 'webhash',
      call_to_action: { type: 'LEARN_MORE', value: { link: 'https://hometown.example/quote' } },
    },
  },
}

const threeTextFeed = {
  id: 'cr-three',
  object_story_spec: {
    page_id: PAGE,
    link_data: {
      link: 'https://hometown.example/quote',
      image_hash: 'threehash',
      call_to_action: { type: 'LEARN_MORE', value: { link: 'https://hometown.example/quote' } },
    },
  },
  asset_feed_spec: {
    optimization_type: 'DEGREES_OF_FREEDOM',
    bodies: [{ text: 'Body 1' }, { text: 'Body 2' }, { text: 'Body 3' }],
    titles: [{ text: 'Title 1' }, { text: 'Title 2' }, { text: 'Title 3' }],
    descriptions: [{ text: 'Desc 1' }, { text: 'Desc 2' }, { text: 'Desc 3' }],
    link_urls: [{ website_url: 'https://hometown.example/quote' }, { website_url: 'https://hometown.example/b' }],
    call_to_action_types: ['LEARN_MORE'],
  },
}

const threeTextLead = {
  id: 'cr-three-lead',
  object_story_spec: {
    page_id: PAGE,
    video_data: {
      video_id: '1803308117578511',
      call_to_action: { type: 'GET_QUOTE', value: { lead_gen_form_id: OLD_FORM } },
    },
  },
  asset_feed_spec: {
    optimization_type: 'DEGREES_OF_FREEDOM',
    bodies: [{ text: 'Body 1' }, { text: 'Body 2' }, { text: 'Body 3' }],
    titles: [{ text: 'Title 1' }, { text: 'Title 2' }, { text: 'Title 3' }],
    descriptions: [{ text: 'Desc 1' }, { text: 'Desc 2' }, { text: 'Desc 3' }],
    call_to_action_types: ['GET_QUOTE'],
    call_to_actions: [{ type: 'GET_QUOTE', value: { lead_gen_form_id: OLD_FORM } }],
    link_urls: [{ website_url: 'https://fb.me/' }],
  },
}

const missingCtaWebsite = {
  id: 'cr-missing-cta',
  object_story_spec: {
    page_id: PAGE,
    link_data: {
      link: 'https://hometown.example/quote',
      message: 'Visit us',
      image_hash: 'webhash',
    },
  },
}

const websiteVideoCreative = {
  id: 'cr-web-video',
  object_story_spec: {
    page_id: PAGE,
    video_data: {
      video_id: '1803308117578511',
      message: 'Video primary',
      title: 'Video headline',
      link_description: 'Video desc',
      image_hash: 'thumbhash',
      image_url: 'https://thumb.example/t.jpg',
      call_to_action: { type: 'LEARN_MORE', value: { link: 'https://hometown.example/quote' } },
    },
  },
}

{
  const before = JSON.stringify(imageCreative)
  const planned = planAdLeadForm(imageCreative, NEW_FORM)
  const link = planned.creative.object_story_spec.link_data
  check('THE SWAP KEEPS EVERY CREATIVE FIELD EXCEPT THE FORM ID', [
    before === JSON.stringify(imageCreative),
    planned.unchanged,
    planned.lead_form_id_before,
    planned.lead_form_id_after,
    link.message,
    link.name,
    link.description,
    link.image_hash,
    link.link,
    link.call_to_action,
    planned.creative.object_story_spec.page_id,
    planned.creative.object_story_spec.instagram_user_id,
    planned.creative.degrees_of_freedom_spec,
    JSON.stringify(planned.creative).includes('SECRET'),
    JSON.stringify(planned.creative).includes('standard_enhancements'),
    planned.kept.images,
    planned.kept.primary_texts,
    planned.kept.headlines,
    planned.kept.call_to_action_types,
  ], [
    true,
    false,
    OLD_FORM,
    NEW_FORM,
    'Primary stays',
    'Headline stays',
    'Desc stays',
    'imghash',
    'https://fb.me/',
    { type: 'GET_QUOTE', value: { lead_gen_form_id: NEW_FORM, link: 'https://fb.me/' } },
    PAGE,
    'ig1',
    { creative_features_spec: { image_touchups: { enroll_status: 'OPT_OUT' } } },
    false,
    false,
    ['imghash'],
    ['Primary stays'],
    ['Headline stays'],
    ['GET_QUOTE'],
  ])

  const video = planAdLeadForm(videoCreative, NEW_FORM)
  check('A VIDEO AD SWAPS THE FORM AND KEEPS THE VIDEO', [
    video.creative.object_story_spec.video_data.video_id,
    video.creative.object_story_spec.video_data.message,
    video.creative.object_story_spec.video_data.title,
    video.creative.object_story_spec.video_data.call_to_action.value.lead_gen_form_id,
    video.kept.videos,
  ], ['1803308117578511', 'Video primary', 'Video headline', NEW_FORM, ['1803308117578511']])

  const feed = planAdLeadForm(feedCreative, NEW_FORM)
  check('A PLACEMENT AD SWAPS THE FORM IN asset_feed_spec AND KEEPS THE IMAGE AND COPY', [
    feed.creative.asset_feed_spec.call_to_actions,
    feed.creative.asset_feed_spec.images.map((image) => image.hash),
    feed.creative.asset_feed_spec.bodies,
    feed.creative.asset_feed_spec.titles,
    feed.creative.asset_feed_spec.descriptions,
    feed.creative.asset_feed_spec.call_to_action_types,
  ], [
    [{ type: 'GET_QUOTE', value: { lead_gen_form_id: NEW_FORM } }],
    ['feedhash'],
    [{ text: 'Feed primary', adlabels: [{ name: 'body' }] }],
    [{ text: 'Feed headline', adlabels: [{ name: 'title' }] }],
    [{ text: 'Feed desc', adlabels: [{ name: 'desc' }] }],
    ['GET_QUOTE'],
  ])

  check('A NON-LEAD BUTTON IS REFUSED', planAdLeadForm(websiteCreative, NEW_FORM).error, 'This ad’s button is not a lead form. Nothing was changed.')
  check('THE SAME FORM IS LEFT ALONE', planAdLeadForm(imageCreative, OLD_FORM).unchanged, true)
  const copied = planCopiedCreative(videoCreative)
  check('A COPY REBUILDS THE CREATIVE AND KEEPS THE FORM', [
    copied.creative.object_story_spec.video_data.video_id,
    copied.creative.object_story_spec.video_data.call_to_action.value.lead_gen_form_id,
  ], ['1803308117578511', OLD_FORM])

  const videoBoth = JSON.parse(JSON.stringify(videoCreative))
  videoBoth.object_story_spec.video_data.image_hash = 'thumbhash'
  videoBoth.object_story_spec.video_data.image_url = 'https://thumb.example/t.jpg'
  const bothSwap = planAdLeadForm(videoBoth, NEW_FORM)
  const bothCopy = planCopiedCreative(videoBoth)
  const bothDesc = planAdDescription(videoBoth, 'New video desc')
  check('VIDEO DATA WITH BOTH THUMBNAIL FIELDS KEEPS ONLY image_hash', [
    bothSwap.creative.object_story_spec.video_data.image_hash,
    bothSwap.creative.object_story_spec.video_data.image_url,
    bothCopy.creative.object_story_spec.video_data.image_hash,
    bothCopy.creative.object_story_spec.video_data.image_url,
    bothDesc.creative.object_story_spec.video_data.image_hash,
    bothDesc.creative.object_story_spec.video_data.image_url,
  ], ['thumbhash', undefined, 'thumbhash', undefined, 'thumbhash', undefined])

  const urlOnly = planAdLeadForm(videoCreative, NEW_FORM)
  check('VIDEO DATA WITH ONLY image_url KEEPS IT', [
    urlOnly.creative.object_story_spec.video_data.image_url,
    urlOnly.creative.object_story_spec.video_data.image_hash,
  ], ['https://thumb.example/t.jpg', undefined])

  const staticAd = {
    id: 'cr-static',
    name: 'Hometown static',
    object_story_spec: {
      page_id: PAGE,
      link_data: {
        link: 'https://fb.me/',
        message: 'Primary stays',
        name: 'Headline stays',
        description: 'Desc stays',
        image_hash: 'imghash',
        call_to_action: { type: 'GET_QUOTE', value: { lead_gen_form_id: OLD_FORM, link: 'https://fb.me/' } },
      },
    },
  }
  const staticSwap = planAdLeadForm(staticAd, NEW_FORM)
  check('A STATIC AD COMES OUT UNCHANGED EXCEPT THE FORM ID', staticSwap.creative.object_story_spec.link_data, {
    link: 'https://fb.me/',
    message: 'Primary stays',
    name: 'Headline stays',
    description: 'Desc stays',
    image_hash: 'imghash',
    call_to_action: { type: 'GET_QUOTE', value: { lead_gen_form_id: NEW_FORM, link: 'https://fb.me/' } },
  })

  const linkBoth = JSON.parse(JSON.stringify(imageCreative))
  const linkPlan = planAdLeadForm(linkBoth, NEW_FORM)
  check('LINK DATA WITH HASH AND PICTURE KEEPS ONLY image_hash', [
    linkPlan.creative.object_story_spec.link_data.image_hash,
    linkPlan.creative.object_story_spec.link_data.picture,
  ], ['imghash', undefined])

  const feedVideo = {
    object_story_spec: { page_id: PAGE },
    asset_feed_spec: {
      videos: [{
        video_id: '1803308117578511',
        thumbnail_hash: 'feedthumb',
        thumbnail_url: 'https://thumb.example/feed.jpg',
        adlabels: [{ name: 'vid' }],
      }],
      bodies: [{ text: 'Feed primary' }],
      call_to_actions: [{ type: 'GET_QUOTE', value: { lead_gen_form_id: OLD_FORM } }],
    },
  }
  const feedVideoPlan = planCopiedCreative(feedVideo)
  check('A FEED VIDEO WITH BOTH THUMBNAIL FIELDS KEEPS ONLY thumbnail_hash', [
    feedVideoPlan.creative.asset_feed_spec.videos[0].thumbnail_hash,
    feedVideoPlan.creative.asset_feed_spec.videos[0].thumbnail_url,
    feedVideoPlan.creative.asset_feed_spec.videos[0].video_id,
  ], ['feedthumb', undefined, '1803308117578511'])

  const toLead = planCreativeToLeadForm(websiteVideoCreative, NEW_FORM)
  check('WEBSITE TO LEAD KEEPS THE VIDEO AND THE COPY', [
    toLead.creative.object_story_spec.video_data.video_id,
    toLead.creative.object_story_spec.video_data.message,
    toLead.creative.object_story_spec.video_data.title,
    toLead.creative.object_story_spec.video_data.link_description,
    toLead.creative.object_story_spec.video_data.image_hash,
    toLead.creative.object_story_spec.video_data.image_url,
    toLead.creative.object_story_spec.video_data.call_to_action.type,
    toLead.creative.object_story_spec.video_data.call_to_action.value.lead_gen_form_id,
    toLead.creative.object_story_spec.video_data.call_to_action.value.link,
    toLead.summary.videos,
    toLead.summary.primary_texts,
    toLead.summary.headlines,
  ], ['1803308117578511', 'Video primary', 'Video headline', 'Video desc', 'thumbhash', undefined, 'LEARN_MORE', NEW_FORM, undefined, ['1803308117578511'], ['Video primary'], ['Video headline']])

  const toWeb = planCreativeToWebsite(videoCreative, 'https://hometown.example/quote')
  check('LEAD TO WEBSITE KEEPS THE VIDEO AND THE COPY', [
    toWeb.creative.object_story_spec.video_data.video_id,
    toWeb.creative.object_story_spec.video_data.message,
    toWeb.creative.object_story_spec.video_data.title,
    toWeb.creative.object_story_spec.video_data.call_to_action.type,
    toWeb.creative.object_story_spec.video_data.call_to_action.value.link,
    toWeb.creative.object_story_spec.video_data.call_to_action.value.lead_gen_form_id,
    toWeb.summary.videos,
    toWeb.summary.lead_form_id,
  ], ['1803308117578511', 'Video primary', 'Video headline', 'GET_QUOTE', 'https://hometown.example/quote', undefined, ['1803308117578511'], null])

  const same = planCopiedCreative(videoCreative)
  check('THE SAME DESTINATION COPY IS UNCHANGED FROM BEFORE', [
    same.creative.object_story_spec.video_data.video_id,
    same.creative.object_story_spec.video_data.call_to_action.value.lead_gen_form_id,
    same.destination,
  ], ['1803308117578511', OLD_FORM, 'instant_form'])

  const keptWeb = planCopiedCreative(threeTextFeed)
  const keptLead = planCopiedCreative(threeTextLead)
  const toLeadThree = planCreativeToLeadForm(threeTextFeed, NEW_FORM)
  const toWebThree = planCreativeToWebsite(threeTextLead, 'https://hometown.example/quote')
  const swapThree = planAdLeadForm(threeTextLead, NEW_FORM)
  const descThree = planAdDescription(threeTextFeed, 'Only one desc')
  check('A COPY KEEPS ALL THREE DESCRIPTIONS, BODIES, TITLES AND EXTRA LINKS', [
    keptWeb.creative.asset_feed_spec.descriptions.map((row) => row.text),
    keptWeb.creative.asset_feed_spec.bodies.map((row) => row.text),
    keptWeb.creative.asset_feed_spec.titles.map((row) => row.text),
    keptWeb.creative.asset_feed_spec.link_urls.map((row) => row.website_url),
    keptLead.creative.asset_feed_spec.descriptions.map((row) => row.text),
    toLeadThree.creative.asset_feed_spec.descriptions.map((row) => row.text),
    toLeadThree.creative.asset_feed_spec.link_urls.map((row) => row.website_url),
    toWebThree.creative.asset_feed_spec.descriptions.map((row) => row.text),
    swapThree.creative.asset_feed_spec.descriptions.map((row) => row.text),
    descThree.creative.asset_feed_spec.bodies.map((row) => row.text),
    descThree.creative.asset_feed_spec.titles.map((row) => row.text),
  ], [
    ['Desc 1', 'Desc 2', 'Desc 3'],
    ['Body 1', 'Body 2', 'Body 3'],
    ['Title 1', 'Title 2', 'Title 3'],
    ['https://hometown.example/quote', 'https://hometown.example/b'],
    ['Desc 1', 'Desc 2', 'Desc 3'],
    ['Desc 1', 'Desc 2', 'Desc 3'],
    ['https://hometown.example/quote', 'https://hometown.example/b'],
    ['Desc 1', 'Desc 2', 'Desc 3'],
    ['Desc 1', 'Desc 2', 'Desc 3'],
    ['Body 1', 'Body 2', 'Body 3'],
    ['Title 1', 'Title 2', 'Title 3'],
  ])

  const missingCopy = planCopiedCreative(missingCtaWebsite)
  const otherLead = planCreativeToLeadForm({
    ...websiteCreative,
    object_story_spec: {
      ...websiteCreative.object_story_spec,
      link_data: { ...websiteCreative.object_story_spec.link_data, call_to_action: { type: 'OTHER', value: { link: 'https://hometown.example/quote' } } },
    },
  }, NEW_FORM)
  check('A MISSING OR OTHER BUTTON FALLS BACK AND NEVER BECOMES BOOK_TRAVEL', [
    missingCopy.summary.cta_type,
    missingCopy.creative.object_story_spec.link_data.call_to_action.type,
    otherLead.summary.cta_type,
    otherLead.creative.object_story_spec.link_data.call_to_action.type,
    planCopiedCreative(websiteCreative).summary.cta_type,
  ], ['LEARN_MORE', 'LEARN_MORE', 'GET_QUOTE', 'GET_QUOTE', 'LEARN_MORE'])

  const feedCopy = planAdCopy(threeTextFeed, readCopyAsk({ primary_texts: ['New 1', 'New 2'], headlines: ['Head A'] }))
  const singleCopy = planAdCopy(websiteCreative, readCopyAsk({ primary_texts: ['New primary'], descriptions: ['New desc'] }))
  check('UPDATE_AD_COPY WORKS FOR BOTH CREATIVE SHAPES AND LEAVES AN OMITTED LIST', [
    feedCopy.primary_texts_after,
    feedCopy.headlines_after,
    feedCopy.descriptions_after,
    feedCopy.creative.asset_feed_spec.bodies.map((row) => row.text),
    feedCopy.creative.object_story_spec.link_data.image_hash,
    singleCopy.creative.object_story_spec.link_data.message,
    singleCopy.creative.object_story_spec.link_data.name,
    singleCopy.creative.object_story_spec.link_data.description,
    singleCopy.kept.images,
  ], [
    ['New 1', 'New 2'],
    ['Head A'],
    ['Desc 1', 'Desc 2', 'Desc 3'],
    ['New 1', 'New 2'],
    'threehash',
    'New primary',
    undefined,
    'New desc',
    ['webhash'],
  ])
  check('UPDATE_AD_COPY REFUSES OVER-LENGTH TEXT AND SEVERAL OPTIONS ON A SINGLE-TEXT CREATIVE', [
    readCopyAsk({ descriptions: ['x'.repeat(256)] }).error,
    readCopyAsk({ headlines: ['x'.repeat(256)] }).error,
    readCopyAsk({ primary_texts: ['x'.repeat(1025)] }).error,
    planAdCopy(websiteCreative, readCopyAsk({ primary_texts: ['One', 'Two'] })).error,
    readCopyAsk({}).error,
  ], [
    'A description is 256 characters. 255 is the most.',
    'A headline is 256 characters. 255 is the most.',
    'A primary text is 1025 characters. 1024 is the most.',
    'This ad has one primary text, one headline and one description. Send one of each, or leave a list off. Nothing was changed.',
    'Send primary_texts, headlines or descriptions. At least one list is needed.',
  ])
  check('CTA VALIDATION FOLLOWS THE DESTINATION', [
    planAdCta(videoCreative, 'SIGN_UP').cta_type_after,
    planAdCta(videoCreative, 'SHOP_NOW').error,
    planAdCta(websiteCreative, 'SHOP_NOW').cta_type_after,
    planAdCta(websiteCreative, 'APPLY_NOW').error,
    planCopiedCreative(threeTextFeed, NEW_FORM, { cta_type: 'SIGN_UP' }).summary.cta_type,
    planCopiedCreative(threeTextFeed, NEW_FORM, { cta_type: 'SHOP_NOW' }).error,
    planCopiedCreative(videoCreative, undefined, { link: 'https://hometown.example/quote', cta_type: 'SHOP_NOW' }).summary.cta_type,
    planCopiedCreative(videoCreative, undefined, { link: 'https://hometown.example/quote', cta_type: 'APPLY_NOW' }).error,
  ], [
    'SIGN_UP',
    'SHOP_NOW is not a button a lead ad can use. Nothing was changed.',
    'SHOP_NOW',
    'APPLY_NOW is not a button a website ad can use. Nothing was changed.',
    'SIGN_UP',
    'SHOP_NOW is not a button a lead ad can use. Nothing was changed.',
    'SHOP_NOW',
    'APPLY_NOW is not a button a website ad can use. Nothing was changed.',
  ])
}

// ---------------------------------------------------------------- meta-manage
const URL_ = 'https://x.supabase.co'
const SERVICE = 'service-key-0123456789abcdef'
const env = { SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, META_ACCESS_TOKEN: 'meta-token' }
const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

const ADS = {
  '120252548107580524': {
    id: '120252548107580524',
    name: 'Hometown image',
    account_id: '111',
    status: 'ACTIVE',
    effective_status: 'ACTIVE',
    adset_id: 'adset1',
    creative: imageCreative,
  },
  '120252377105250524': {
    id: '120252377105250524',
    name: 'Hometown video',
    account_id: '111',
    status: 'ACTIVE',
    effective_status: 'ACTIVE',
    adset_id: 'adset1',
    creative: videoCreative,
  },
  website: {
    id: 'website',
    name: 'Website ad',
    account_id: '111',
    status: 'ACTIVE',
    effective_status: 'ACTIVE',
    adset_id: 'adset-web',
    creative: websiteCreative,
  },
  webvideo: {
    id: 'webvideo',
    name: 'Website video',
    account_id: '111',
    status: 'ACTIVE',
    effective_status: 'ACTIVE',
    adset_id: 'adset-web',
    creative: websiteVideoCreative,
  },
  notmine: {
    id: 'notmine',
    name: 'Somebody else',
    account_id: '999',
    status: 'ACTIVE',
    effective_status: 'ACTIVE',
    adset_id: 'x',
    creative: imageCreative,
  },
  three: {
    id: 'three',
    name: 'Three texts',
    account_id: '111',
    status: 'ACTIVE',
    effective_status: 'ACTIVE',
    adset_id: 'adset-web',
    creative: threeTextFeed,
  },
  threelead: {
    id: 'threelead',
    name: 'Three lead texts',
    account_id: '111',
    status: 'PAUSED',
    effective_status: 'PAUSED',
    adset_id: 'adset1',
    creative: threeTextLead,
  },
  missingcta: {
    id: 'missingcta',
    name: 'Missing button',
    account_id: '111',
    status: 'ACTIVE',
    effective_status: 'ACTIVE',
    adset_id: 'adset-web',
    creative: missingCtaWebsite,
  },
}

const FORMS = {
  [NEW_FORM]: { id: NEW_FORM, name: 'New Hometown form', status: 'ACTIVE', page_id: PAGE },
  [OLD_FORM]: { id: OLD_FORM, name: 'Old Hometown form', status: 'ACTIVE', page_id: PAGE },
  '999999999999999': { id: '999999999999999', name: 'Other Page', status: 'ACTIVE', page_id: OTHER_PAGE },
  '888888888888888': { id: '888888888888888', name: 'Paused form', status: 'ARCHIVED', page_id: PAGE },
}

const posts = []
const gets = []
let handler
globalThis.Deno = { env: { get: (name) => env[name] }, serve: (h) => (handler = h) }
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  const method = init.method || 'GET'
  if (u.origin === URL_ && u.pathname.startsWith('/rest/v1/clients')) {
    return answer([{ id: 'c1', name: 'Hometown Roofing', meta_ad_account_id: '111', meta_page_id: PAGE, meta_pixel_id: null }])
  }
  if (u.origin === URL_ && (u.pathname.startsWith('/rest/v1/onboarding_intake') || u.pathname.startsWith('/rest/v1/ghl_setup'))) {
    return answer([])
  }
  if (u.origin !== 'https://graph.facebook.com') return answer({}, 404)
  const path = u.pathname.replace(/^\/v[0-9.]+\//, '').replace(/\/$/, '')
  if (method === 'GET') {
    gets.push(path)
    if (path === 'act_111/adimages') {
      return answer({ data: [{ hash: 'imghash', url: 'https://cdn.example/img.jpg?access_token=SECRET' }] })
    }
    if (path === '1803308117578511') {
      return answer({
        id: '1803308117578511',
        title: 'Roof clip',
        length: 18.5,
        source: 'https://video.example/play.mp4?access_token=SECRET',
        picture: 'https://video.example/thumb.jpg?access_token=SECRET',
      })
    }
    if (path === '1803308117578511/captions') {
      return answer({ data: [{ id: 'cap1', locale: 'en_US', uri: 'https://video.example/cap.vtt?access_token=SECRET' }] })
    }
    if (FORMS[path]) return answer(FORMS[path])
    if (ADS[path]) return answer(ADS[path])
    if (path === 'adset1') return answer({ id: 'adset1', name: 'Lead set', account_id: '111', status: 'ACTIVE', effective_status: 'ACTIVE', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD', promoted_object: { page_id: PAGE } })
    if (path === 'adset-web') return answer({ id: 'adset-web', name: 'Website set', account_id: '111', status: 'ACTIVE', effective_status: 'ACTIVE', optimization_goal: 'OFFSITE_CONVERSIONS', destination_type: 'WEBSITE', promoted_object: { pixel_id: '111222333' } })
    if (path === 'adset-foreign') return answer({ id: 'adset-foreign', name: 'Other account', account_id: '999', status: 'ACTIVE', effective_status: 'ACTIVE', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD' })
    if (path === 'adset-dead') return answer({ id: 'adset-dead', name: 'Archived', account_id: '111', status: 'ARCHIVED', effective_status: 'ARCHIVED', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD' })
    if (path === 'act_111/adspixels') return answer({ data: [{ id: '111222333', name: 'Owned' }, { id: 444555666, name: 'Shared' }] })
    return answer({ error: { message: 'Unsupported get request.', code: 100 } }, 400)
  }
  const body = Object.fromEntries(new URLSearchParams(String(init.body || '')))
  posts.push({ path, body })
  if (path === 'act_111/adcreatives') return answer({ id: `new-cr-${posts.length}` })
  if (path === 'act_111/ads') return answer({ id: 'new-ad-1' })
  if (ADS[path] || path === '120252548107580524' || path === '120252377105250524' || path === 'three' || path === 'threelead' || path === 'website' || path === 'missingcta') return answer({ success: true })
  return answer({ error: { message: 'Unsupported post.', code: 100 } }, 400)
}
await import('../supabase/functions/meta-manage/model.js')

const manage = async (body) => {
  posts.length = 0
  gets.length = 0
  const res = await handler(new Request(`${URL_}/functions/v1/meta-manage`, {
    method: 'POST',
    headers: { authorization: `Bearer ${SERVICE}`, 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: 'c1', ...body }),
  }))
  return { status: res.status, body: await res.json().catch(() => null), posts: posts.slice(), gets: gets.slice() }
}

{
  const dry = await manage({ action: 'swap_ad_lead_form', ad_id: '120252548107580524', lead_form_id: NEW_FORM, dry_run: true })
  check('DRY RUN RETURNS BEFORE AND AFTER AND WRITES NOTHING', [
    dry.status,
    dry.body.dry_run,
    dry.body.ads[0].lead_form_id_before,
    dry.body.ads[0].lead_form_id_after,
    dry.body.ads[0].kept.images,
    dry.body.ads[0].kept.primary_texts,
    dry.posts.length,
  ], [200, true, OLD_FORM, NEW_FORM, ['imghash'], ['Primary stays'], 0])

  const swapped = await manage({ action: 'swap_ad_lead_form', ad_id: '120252548107580524', lead_form_id: NEW_FORM })
  const created = swapped.posts.find((p) => p.path === 'act_111/adcreatives')
  const pointed = swapped.posts.find((p) => p.path === '120252548107580524')
  const story = created ? JSON.parse(created.body.object_story_spec) : {}
  check('A REAL SWAP POSTS A NEW CREATIVE AND POINTS THE SAME AD AT IT, STATUS NOT SENT', [
    swapped.status,
    swapped.body.ads[0].new_creative_id,
    story.link_data.call_to_action.value.lead_gen_form_id,
    story.link_data.message,
    story.link_data.image_hash,
    pointed && JSON.parse(pointed.body.creative).creative_id,
    pointed && pointed.body.status,
  ], [200, swapped.body.ads[0].new_creative_id, NEW_FORM, 'Primary stays', 'imghash', swapped.body.ads[0].new_creative_id, undefined])

  const wrong = await manage({ action: 'swap_ad_lead_form', ad_id: '120252548107580524', lead_form_id: '999999999999999', dry_run: true })
  const inactive = await manage({ action: 'swap_ad_lead_form', ad_id: '120252548107580524', lead_form_id: '888888888888888', dry_run: true })
  check('A WRONG-PAGE OR INACTIVE FORM IS REFUSED', [
    /same Facebook Page/.test(wrong.body.ads[0].error),
    /not active/.test(inactive.body.ads[0].error),
    wrong.posts.length,
    inactive.posts.length,
  ], [true, true, 0, 0])

  const notLead = await manage({ action: 'swap_ad_lead_form', ad_id: 'website', lead_form_id: NEW_FORM, dry_run: true })
  check('A NON-LEAD CTA IS REFUSED', [/not a lead form/.test(notLead.body.ads[0].error), notLead.posts.length], [true, 0])

  const stranger = await manage({ action: 'swap_ad_lead_form', ad_id: 'notmine', lead_form_id: NEW_FORM })
  check('AN AD NOT IN THIS CLIENT’S ACCOUNT IS REFUSED', [stranger.status, /does not belong/.test(stranger.body.error), stranger.posts.length], [400, true, 0])

  const dupDry = await manage({ action: 'copy_published_ad', ad_id: '120252377105250524', dry_run: true })
  check('DUPLICATE DEFAULTS TO PAUSED AND DRY RUN WRITES NOTHING', [
    dupDry.status,
    dupDry.body.dry_run,
    dupDry.body.new_status,
    dupDry.body.adset_id,
    dupDry.body.kept.videos,
    dupDry.posts.length,
  ], [200, true, 'PAUSED', 'adset1', ['1803308117578511'], 0])

  const dup = await manage({ action: 'copy_published_ad', ad_id: '120252377105250524', lead_form_id: NEW_FORM, pause_original: true })
  const adPost = dup.posts.find((p) => p.path === 'act_111/ads')
  const pausePost = dup.posts.find((p) => p.path === '120252377105250524')
  check('A REAL DUPLICATE CREATES A PAUSED AD IN THE SAME AD SET AND CAN PAUSE THE ORIGINAL', [
    dup.status,
    dup.body.new_ad_id,
    dup.body.new_status,
    adPost && adPost.body.status,
    adPost && adPost.body.adset_id,
    pausePost && pausePost.body.status,
    dup.body.original_paused,
  ], [200, 'new-ad-1', 'PAUSED', 'PAUSED', 'adset1', 'PAUSED', true])

  const toLeadDry = await manage({ action: 'copy_published_ad', ad_id: 'webvideo', lead_form_id: NEW_FORM, target_ad_set_id: 'adset1', dry_run: true })
  check('WEBSITE TO LEAD DRY RUN KEEPS MEDIA AND COPY, DEFAULTS TO PAUSED, AND WRITES NOTHING', [
    toLeadDry.status,
    toLeadDry.body.dry_run,
    toLeadDry.body.new_status,
    toLeadDry.body.adset_id,
    toLeadDry.body.destination,
    toLeadDry.body.creative_summary.videos,
    toLeadDry.body.creative_summary.primary_texts,
    toLeadDry.body.creative_summary.headlines,
    toLeadDry.body.creative_summary.lead_form_id,
    toLeadDry.body.creative_summary.cta_type,
    toLeadDry.posts.length,
  ], [200, true, 'PAUSED', 'adset1', 'instant_form', ['1803308117578511'], ['Video primary'], ['Video headline'], NEW_FORM, 'LEARN_MORE', 0])

  const toWebDry = await manage({ action: 'copy_published_ad', ad_id: '120252377105250524', link: 'https://hometown.example/quote', target_ad_set_id: 'adset-web', dry_run: true })
  check('LEAD TO WEBSITE DRY RUN KEEPS MEDIA AND COPY AND WRITES NOTHING', [
    toWebDry.status,
    toWebDry.body.destination,
    toWebDry.body.adset_id,
    toWebDry.body.creative_summary.videos,
    toWebDry.body.creative_summary.primary_texts,
    toWebDry.body.creative_summary.link,
    toWebDry.body.creative_summary.lead_form_id,
    toWebDry.body.creative_summary.cta_type,
    toWebDry.body.new_status,
    toWebDry.posts.length,
  ], [200, 'website', 'adset-web', ['1803308117578511'], ['Video primary'], 'https://hometown.example/quote', null, 'GET_QUOTE', 'PAUSED', 0])

  const foreignSet = await manage({ action: 'copy_published_ad', ad_id: '120252377105250524', target_ad_set_id: 'adset-foreign', dry_run: true })
  check('A TARGET AD SET IN ANOTHER ACCOUNT IS REFUSED', [foreignSet.status, /does not belong/.test(foreignSet.body.error), foreignSet.posts.length], [400, true, 0])

  const wrongOpt = await manage({ action: 'copy_published_ad', ad_id: '120252377105250524', link: 'https://hometown.example/quote', target_ad_set_id: 'adset1', dry_run: true })
  check('AN INCOMPATIBLE TARGET OPTIMIZATION IS REFUSED', [wrongOpt.status, /website/.test(wrongOpt.body.error), wrongOpt.posts.length], [400, true, 0])

  const deadSet = await manage({ action: 'copy_published_ad', ad_id: '120252377105250524', target_ad_set_id: 'adset-dead', dry_run: true })
  check('AN ARCHIVED TARGET AD SET IS REFUSED', [deadSet.status, /archived or deleted/.test(deadSet.body.error), deadSet.posts.length], [400, true, 0])

  const sharedPix = await manage({ action: 'copy_published_ad', ad_id: '120252377105250524', link: 'https://hometown.example/quote', target_ad_set_id: 'adset-web', pixel_id: '444555666', dry_run: true })
  const foreignPix = await manage({ action: 'copy_published_ad', ad_id: '120252377105250524', link: 'https://hometown.example/quote', target_ad_set_id: 'adset-web', pixel_id: '999888777', dry_run: true })
  check('A SHARED PIXEL THE ACCOUNT LISTS IS ACCEPTED, AND ONE IT DOES NOT LIST IS REFUSED', [
    sharedPix.status, sharedPix.body.pixel_id, sharedPix.posts.length, foreignPix.status, /not on/.test(foreignPix.body.error), foreignPix.posts.length,
  ], [200, '444555666', 0, 400, true, 0])

  const media = await manage({ action: 'ad_media', ad_id: '120252377105250524' })
  check('AD MEDIA READS THE VIDEO WITHOUT WRITING, AND STRIPS THE TOKEN', [
    media.status,
    media.posts.length,
    media.body.videos[0].video_id,
    media.body.videos[0].title,
    media.body.videos[0].length,
    media.body.videos[0].source,
    media.body.videos[0].thumbnail,
    media.body.videos[0].captions[0],
    /SECRET|access_token=meta-token/.test(JSON.stringify(media.body)),
  ], [200, 0, '1803308117578511', 'Roof clip', 18.5, 'https://video.example/play.mp4', 'https://video.example/thumb.jpg', { id: 'cap1', locale: 'en_US', uri: 'https://video.example/cap.vtt', text: null }, false])

  const imageMedia = await manage({ action: 'ad_media', ad_id: '120252548107580524' })
  check('AD MEDIA READS IMAGE HASHES AND URLS', [
    imageMedia.body.images.some((image) => image.hash === 'imghash'),
    imageMedia.posts.length,
  ], [true, 0])

  const mediaStranger = await manage({ action: 'ad_media', ad_id: 'notmine' })
  check('AD MEDIA REFUSES AN AD OUTSIDE THE ACCOUNT', [mediaStranger.status, /does not belong/.test(mediaStranger.body.error), mediaStranger.posts.length], [400, true, 0])

  const copyDry = await manage({ action: 'update_ad_copy', ad_id: 'three', primary_texts: ['New 1', 'New 2', 'New 3'], dry_run: true })
  const copySingleDry = await manage({ action: 'update_ad_copy', ad_id: 'website', headlines: ['New headline'], dry_run: true })
  const copyStringDry = await manage({ action: 'update_ad_copy', ad_id: 'three', primary_texts: ['New 1', 'New 2', 'New 3'], dry_run: 'true' })
  check('UPDATE_AD_COPY DRY RUN SHOWS BEFORE AND AFTER AND WRITES NOTHING', [
    copyDry.status, copyDry.body.dry_run, copyDry.body.ads[0].primary_texts_before, copyDry.body.ads[0].primary_texts_after, copyDry.body.ads[0].descriptions_before, copyDry.posts.length,
    copySingleDry.body.ads[0].headlines_after, copySingleDry.posts.length,
    copyStringDry.status, copyStringDry.body.dry_run, copyStringDry.posts.length,
  ], [200, true, ['Body 1', 'Body 2', 'Body 3'], ['New 1', 'New 2', 'New 3'], ['Desc 1', 'Desc 2', 'Desc 3'], 0, ['New headline'], 0, 200, true, 0])

  const copyLive = await manage({ action: 'update_ad_copy', ad_id: 'three', descriptions: ['Only kept?'] })
  const copyCreated = copyLive.posts.find((p) => p.path === 'act_111/adcreatives')
  const copyFeed = copyCreated ? JSON.parse(copyCreated.body.asset_feed_spec) : {}
  check('A REAL COPY CHANGE POSTS A NEW CREATIVE AND KEEPS THE OTHER LISTS', [
    copyLive.status, copyFeed.descriptions.map((row) => row.text), copyFeed.bodies.map((row) => row.text), copyLive.posts.some((p) => p.path === 'three'),
  ], [200, ['Only kept?'], ['Body 1', 'Body 2', 'Body 3'], true])

  const copyLong = await manage({ action: 'update_ad_copy', ad_id: 'three', descriptions: ['x'.repeat(256)], dry_run: true })
  const copyMany = await manage({ action: 'update_ad_copy', ad_id: 'website', primary_texts: ['One', 'Two'], dry_run: true })
  check('UPDATE_AD_COPY REFUSES OVER-LENGTH TEXT AND SEVERAL OPTIONS ON A SINGLE-TEXT CREATIVE', [
    copyLong.status, /255/.test(copyLong.body.error), copyLong.posts.length,
    copyMany.body.ads[0].refused, /one primary text/.test(copyMany.body.ads[0].error), copyMany.posts.length,
  ], [400, true, 0, true, true, 0])

  const threeDup = await manage({ action: 'copy_published_ad', ad_id: 'three', dry_run: true })
  const threeToLead = await manage({ action: 'copy_published_ad', ad_id: 'three', lead_form_id: NEW_FORM, target_ad_set_id: 'adset1', dry_run: true })
  const threeLeadWeb = await manage({ action: 'copy_published_ad', ad_id: 'threelead', link: 'https://hometown.example/quote', target_ad_set_id: 'adset-web', dry_run: true })
  check('WEBSITE AND LEAD COPIES KEEP ALL THREE DESCRIPTIONS', [
    threeDup.body.creative_summary.descriptions, threeToLead.body.creative_summary.descriptions, threeLeadWeb.body.creative_summary.descriptions, threeDup.posts.length,
  ], [['Desc 1', 'Desc 2', 'Desc 3'], ['Desc 1', 'Desc 2', 'Desc 3'], ['Desc 1', 'Desc 2', 'Desc 3'], 0])

  const missingDup = await manage({ action: 'copy_published_ad', ad_id: 'missingcta', dry_run: true })
  check('A COPY WHOSE SOURCE BUTTON IS MISSING GETS LEARN_MORE, NOT BOOK_TRAVEL', [
    missingDup.body.creative_summary.cta_type, missingDup.body.creative_summary.cta_type === 'BOOK_TRAVEL', missingDup.posts.length,
  ], ['LEARN_MORE', false, 0])

  const callCopy = await manage({ action: 'copy_published_ad', ad_id: 'website', cta_type: 'CALL_NOW', phone: '(555) 555-0123', dry_run: true })
  const callCopyMissing = await manage({ action: 'copy_published_ad', ad_id: 'website', cta_type: 'CALL_NOW', dry_run: true })
  const learnCopy = await manage({ action: 'copy_published_ad', ad_id: 'website', cta_type: 'LEARN_MORE', dry_run: true })
  check('COPY CALL_NOW SENDS tel:+E164, A MISSING PHONE FAILS THE DRY RUN, AND LEARN_MORE IS UNCHANGED', [
    callCopy.status, callCopy.body.call_to_action, callCopy.body.phone, callCopy.body.creative_summary.link, callCopy.posts.length,
    callCopyMissing.status, /phone/i.test(callCopyMissing.body.error || ''), callCopyMissing.posts.length,
    learnCopy.status, learnCopy.body.creative_summary.cta_type, learnCopy.body.creative_summary.link, learnCopy.body.call_to_action || null, learnCopy.posts.length,
  ], [
    200, { type: 'CALL_NOW', value: { link: 'tel:+15555550123' } }, '+*******0123', 'https://hometown.example/quote', 0,
    400, true, 0,
    200, 'LEARN_MORE', 'https://hometown.example/quote', null, 0,
  ])

  const leadCtaBad = await manage({ action: 'copy_published_ad', ad_id: 'threelead', cta_type: 'SHOP_NOW', dry_run: true })
  const leadCtaOk = await manage({ action: 'copy_published_ad', ad_id: 'three', lead_form_id: NEW_FORM, target_ad_set_id: 'adset1', cta_type: 'SIGN_UP', dry_run: true })
  const webCtaBad = await manage({ action: 'update_ad_cta', ad_id: 'website', cta_type: 'APPLY_NOW', dry_run: true })
  const webCtaOk = await manage({ action: 'update_ad_cta', ad_id: 'website', cta_type: 'SHOP_NOW', dry_run: true })
  const leadCtaUpdate = await manage({ action: 'update_ad_cta', ad_id: 'threelead', cta_type: 'LEARN_MORE', dry_run: true })
  const ctaStringDry = await manage({ action: 'update_ad_cta', ad_id: 'website', cta_type: 'SHOP_NOW', dry_run: 'true' })
  check('CTA VALIDATION PER DESTINATION, AND DRY RUNS WRITE NOTHING', [
    leadCtaBad.status, /lead ad/.test(leadCtaBad.body.error), leadCtaOk.body.creative_summary.cta_type, leadCtaOk.posts.length,
    webCtaBad.body.ads[0].refused, /website ad/.test(webCtaBad.body.ads[0].error), webCtaOk.body.ads[0].cta_type_after, webCtaOk.posts.length,
    leadCtaUpdate.body.ads[0].cta_type_before, leadCtaUpdate.body.ads[0].cta_type_after, leadCtaUpdate.posts.length,
    ctaStringDry.status, ctaStringDry.body.dry_run, ctaStringDry.posts.length,
  ], [400, true, 'SIGN_UP', 0, true, true, 'SHOP_NOW', 0, 'GET_QUOTE', 'LEARN_MORE', 0, 200, true, 0])

  const copyStranger = await manage({ action: 'update_ad_copy', ad_id: 'notmine', primary_texts: ['Nope'] })
  const ctaStranger = await manage({ action: 'update_ad_cta', ad_id: 'notmine', cta_type: 'LEARN_MORE' })
  check('UPDATE_AD_COPY AND UPDATE_AD_CTA REFUSE AN AD OUTSIDE THE ACCOUNT', [
    copyStranger.status, /does not belong/.test(copyStranger.body.error), copyStranger.posts.length,
    ctaStranger.status, /does not belong/.test(ctaStranger.body.error), ctaStranger.posts.length,
  ], [400, true, 0, 400, true, 0])
}

// ---------------------------------------------------------------- Bot door
const GID = '22222222-3333-4444-8555-666666666666'
const HAND_KEY = `wcb_${'12ab34cd'.repeat(6)}`
const sha = (t) => createHash('sha256').update(t).digest('hex')

function doorDb(tables) {
  const from = (name) => {
    const rows = tables[name] || (tables[name] = [])
    const q = { filters: [], insert: null, update: null }
    const hit = () => rows.filter((r) => q.filters.every((f) => f(r)))
    const api = {
      select: () => api,
      eq: (k, v) => (q.filters.push((r) => r[k] === v), api),
      is: (k, v) => (q.filters.push((r) => (r[k] ?? null) === v), api),
      in: (k, vs) => (q.filters.push((r) => vs.includes(r[k])), api),
      gte: (k, v) => (q.filters.push((r) => String(r[k]) >= String(v)), api),
      not: (k, _is, v) => (q.filters.push((r) => (r[k] ?? null) !== v), api),
      limit: () => api,
      order: () => api,
      insert: (row) => ((q.insert = row), api),
      update: (patch) => ((q.update = patch), api),
      maybeSingle: async () => ({ data: hit()[0] || null, error: null }),
      then: (done) => {
        if (q.insert) rows.push(...[].concat(q.insert).map((r) => ({ created_at: new Date().toISOString(), ...r })))
        else if (q.update) hit().forEach((r) => Object.assign(r, q.update))
        done({ data: q.insert || q.update ? null : hit(), error: null })
      },
    }
    return api
  }
  return { from, rpc: async () => ({ data: null, error: null }) }
}

function door() {
  const tables = {
    bot_keys: [{ id: 'h1', name: 'Grok Bot 2.0', key_hash: sha(HAND_KEY), revoked_at: null, can_act: true, act_limits: { run_meta_ads: true, max_per_day: 40 } }],
    clients: [{ id: GID, name: 'Hometown Roofing', archived: false, paused_at: null, meta_ad_account_id: '111', bot_full_meta: true }],
    bot_actions: [],
  }
  const calls = []
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    const fn = String(url).split('/functions/v1/')[1] || 'channel'
    calls.push({ fn, body, auth: init.headers.Authorization || '' })
    if (fn === 'channel') return answer({ ok: true })
    if (fn === 'meta-manage' && body.action === 'swap_ad_lead_form') {
      if ((body.ad_ids || []).includes('notmine') || body.ad_id === 'notmine') {
        return answer({ error: "That ad does not belong to Hometown Roofing's ad account." }, 400)
      }
      const ids = body.ad_ids || [body.ad_id]
      const ads = ids.map((id) => ({
        ok: true,
        ad_id: id,
        name: 'Hometown image',
        status: 'ACTIVE',
        unchanged: false,
        creative_id: '2239795353273078',
        ...(body.dry_run ? {} : { new_creative_id: '3349795353273078' }),
        lead_form_id_before: OLD_FORM,
        lead_form_id_after: body.lead_form_id,
        kept: { images: ['imghash'], videos: [], primary_texts: ['Primary stays'], headlines: ['Headline stays'], lead_form_ids: [body.dry_run ? OLD_FORM : body.lead_form_id], call_to_action_types: ['GET_QUOTE'] },
      }))
      return answer({ ok: true, dry_run: body.dry_run === true, lead_form_id: body.lead_form_id, ads })
    }
    if (fn === 'meta-manage' && body.action === 'copy_published_ad') {
      if (body.ad_id === 'notmine') return answer({ error: "That ad does not belong to Hometown Roofing's ad account." }, 400)
      const status = body.status || 'PAUSED'
      if (body.target_ad_set_id === 'adset-foreign') return answer({ error: "That ad set does not belong to Hometown Roofing's ad account. Nothing was created." }, 400)
      if (body.link && body.target_ad_set_id === 'adset1') return answer({ error: 'A website ad needs an ad set that sends people to a website (destination WEBSITE, or optimisation such as OFFSITE_CONVERSIONS or LINK_CLICKS). That ad set does not. Nothing was created.' }, 400)
      return answer({
        ok: true,
        dry_run: body.dry_run === true,
        ad_id: body.ad_id,
        name: 'Hometown video',
        status: 'ACTIVE',
        adset_id: body.target_ad_set_id || 'adset1',
        source_adset_id: 'adset1',
        creative_id: 'cr-video',
        lead_form_id_before: OLD_FORM,
        lead_form_id_after: body.link ? null : (body.lead_form_id || OLD_FORM),
        kept: { videos: ['1803308117578511'] },
        destination: body.link ? 'website' : 'instant_form',
        creative_summary: { destination: body.link ? 'website' : 'instant_form', videos: ['1803308117578511'], primary_texts: ['Video primary'], headlines: ['Video headline'], descriptions: ['Desc 1', 'Desc 2', 'Desc 3'], link: body.link || 'https://fb.me/', lead_form_id: body.link ? null : (body.lead_form_id || OLD_FORM), cta_type: body.cta_type || (body.link ? 'GET_QUOTE' : 'GET_QUOTE') },
        target_ad_set: { id: body.target_ad_set_id || 'adset1' },
        new_name: 'WC_Hometown video (copy)',
        new_status: status,
        pause_original: body.pause_original === true,
        ...(body.dry_run ? {} : { new_ad_id: '120259999999999999', new_creative_id: '3349795353273078', original_paused: body.pause_original === true }),
      })
    }
    if (fn === 'meta-manage' && body.action === 'update_ad_copy') {
      if ((body.ad_ids || []).includes('notmine') || body.ad_id === 'notmine') {
        return answer({ error: "That ad does not belong to Hometown Roofing's ad account." }, 400)
      }
      if (Array.isArray(body.primary_texts) && body.primary_texts.length > 1 && (body.ad_ids || []).includes('website')) {
        return answer({ ok: false, dry_run: body.dry_run === true, ads: [{ ok: false, refused: true, ad_id: 'website', error: 'This ad has one primary text, one headline and one description. Send one of each, or leave a list off. Nothing was changed.' }] })
      }
      const ids = body.ad_ids || [body.ad_id]
      const ads = ids.map((id) => ({
        ok: true, ad_id: id, name: 'Three texts', status: 'ACTIVE', unchanged: false, creative_id: 'crthree',
        ...(body.dry_run ? {} : { new_creative_id: 'newcopy1' }),
        primary_texts_before: ['Body 1', 'Body 2', 'Body 3'], headlines_before: ['Title 1'], descriptions_before: ['Desc 1', 'Desc 2', 'Desc 3'],
        primary_texts_after: body.primary_texts || ['Body 1', 'Body 2', 'Body 3'], headlines_after: body.headlines || ['Title 1'], descriptions_after: body.descriptions || ['Desc 1', 'Desc 2', 'Desc 3'],
        kept: { images: ['threehash'] },
      }))
      return answer({ ok: true, dry_run: body.dry_run === true, ads })
    }
    if (fn === 'meta-manage' && body.action === 'update_ad_cta') {
      if ((body.ad_ids || []).includes('notmine') || body.ad_id === 'notmine') {
        return answer({ error: "That ad does not belong to Hometown Roofing's ad account." }, 400)
      }
      if (body.cta_type === 'APPLY_NOW') {
        return answer({ ok: false, dry_run: body.dry_run === true, ads: [{ ok: false, refused: true, ad_id: (body.ad_ids || [])[0], error: 'APPLY_NOW is not a button a website ad can use. Nothing was changed.' }] })
      }
      const ids = body.ad_ids || [body.ad_id]
      const ads = ids.map((id) => ({
        ok: true, ad_id: id, name: 'Website ad', status: 'ACTIVE', unchanged: false, creative_id: 'crweb1',
        ...(body.dry_run ? {} : { new_creative_id: 'newcta1' }),
        cta_type_before: 'LEARN_MORE', cta_type_after: body.cta_type, destination: 'website', kept: { images: ['webhash'] },
      }))
      return answer({ ok: true, dry_run: body.dry_run === true, cta_type: body.cta_type, ads })
    }
    if (fn === 'meta-manage' && body.action === 'ad_media') {
      if (body.ad_id === 'notmine') return answer({ error: "That ad does not belong to Hometown Roofing's ad account." }, 400)
      return answer({
        ok: true,
        ad_id: body.ad_id,
        name: 'Hometown video',
        status: 'ACTIVE',
        adset_id: 'adset1',
        creative_id: 'cr-video',
        images: [],
        videos: [{ video_id: '1803308117578511', title: 'Roof clip', length: 18.5, source: 'https://video.example/play.mp4', thumbnail: 'https://video.example/thumb.jpg', captions: [] }],
      })
    }
    return answer({ error: `no stand-in for ${fn} ${body.action}` }, 400)
  }
  const handler = createBotDoorHandler({
    createClient: () => doorDb(tables),
    env: (name) => ({ SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: 'the-service-key' })[name] || '',
    fetch,
  })
  const ask = async (payload) => {
    const res = await handler(new Request(`${URL_}/functions/v1/bot-door`, {
      method: 'POST',
      headers: { authorization: `Bearer ${HAND_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }))
    return { status: res.status, body: await res.json() }
  }
  return { tables, calls, ask }
}

{
  const why = 'Move Hometown Roofing onto the new instant form.'
  const dryDoor = door()
  const dry = await dryDoor.ask({ action: 'swap_ad_lead_form', client_id: GID, ad_id: '120252548107580524', lead_form_id: NEW_FORM, why, dry_run: true })
  check('THE DOOR DRY RUN WRITES NOTHING', [
    dry.status,
    dry.body.dry_run,
    dry.body.ads[0].lead_form_id_before,
    dry.body.ads[0].lead_form_id_after,
    dryDoor.tables.bot_actions.length,
    dryDoor.calls.filter((c) => c.body?.action === 'swap_ad_lead_form' && c.body.dry_run !== true).length,
  ], [200, true, OLD_FORM, NEW_FORM, 0, 0])

  const live = door()
  const swapped = await live.ask({ action: 'swap_ad_lead_form', client_id: GID, ad_ids: ['120252548107580524', '120252377105250524'], lead_form_id: NEW_FORM, why })
  const row = live.tables.bot_actions[0]
  check('THE UNDO LOG RECORDS THE OLD CREATIVE ID', [
    swapped.status,
    live.tables.bot_actions.length,
    row.kind,
    row.before.creative_id,
    row.after.creative_id,
    undoOf({ ...row, client_id: GID }),
  ], [200, 2, 'swap_ad_lead_form', '2239795353273078', '3349795353273078', { fn: 'meta-manage', label: 'Put the previous lead form back', body: { action: 'set_ad_creative', client_id: GID, ad_id: '120252548107580524', creative_id: '2239795353273078' }, done: 'The ad points at the previous creative again.' }])

  const dupDoor = door()
  const dup = await dupDoor.ask({ action: 'duplicate_ad', client_id: GID, ad_id: '120252377105250524', why, pause_original: true })
  check('DUPLICATE DEFAULTS TO PAUSED AND LOGS BOTH ROWS', [
    dup.status,
    dup.body.new_status,
    dup.body.new_ad_id,
    dupDoor.calls.find((c) => c.body?.action === 'copy_published_ad' && c.body.dry_run !== true).body.status,
    dupDoor.tables.bot_actions.map((item) => [item.kind, item.object_id, item.status]),
    undoOf({ ...dupDoor.tables.bot_actions[0], client_id: GID }).label,
  ], [200, 'PAUSED', '120259999999999999', 'PAUSED', [['duplicate_ad', '120259999999999999', 'done'], ['set_meta_status', '120252377105250524', 'done']], 'Pause this ad'])

  const reader = door()
  reader.tables.clients[0].paused_at = new Date().toISOString()
  reader.tables.bot_keys[0].can_act = false
  const media = await reader.ask({ action: 'ad_media', client_id: GID, ad_id: '120252377105250524' })
  check('AD MEDIA READS FOR ANY OPEN KEY AND WRITES NOTHING', [
    media.status,
    media.body.videos[0].video_id,
    media.body.videos[0].source,
    reader.tables.bot_actions.length,
    reader.calls.filter((c) => c.body?.action === 'ad_media').length,
  ], [200, '1803308117578511', 'https://video.example/play.mp4', 0, 1])

  const stranger = door()
  const refused = await stranger.ask({ action: 'swap_ad_lead_form', client_id: GID, ad_id: 'notmine', lead_form_id: NEW_FORM, why })
  check('THE DOOR REFUSES AN AD THAT IS NOT IN THIS CLIENT’S ACCOUNT', [refused.status, /does not belong/.test(refused.body.error), stranger.tables.bot_actions.length], [400, true, 0])

  const dryDup = door()
  const dryCopy = await dryDup.ask({ action: 'duplicate_ad', client_id: GID, ad_id: '120252377105250524', why, dry_run: true })
  check('THE DOOR DRY RUN DEFAULTS TO PAUSED AND WRITES NOTHING', [
    dryCopy.status, dryCopy.body.dry_run, dryCopy.body.new_status, dryCopy.body.adset_id, dryDup.tables.bot_actions.length, dryDup.calls.filter((c) => c.body?.action === 'copy_published_ad' && c.body.dry_run !== true).length,
  ], [200, true, 'PAUSED', 'adset1', 0, 0])

  const moveDoor = door()
  const moved = await moveDoor.ask({ action: 'duplicate_ad', client_id: GID, ad_id: '120252377105250524', target_ad_set_id: 'adset-web', link: 'https://hometown.example/quote', why, dry_run: true })
  check('THE DOOR DRY RUN CAN SWITCH DESTINATION AND TARGET AD SET, AND WRITES NOTHING', [
    moved.status, moved.body.destination, moved.body.adset_id, moved.body.creative_summary.videos, moveDoor.tables.bot_actions.length,
  ], [200, 'website', 'adset-web', ['1803308117578511'], 0])

  const foreignDoor = door()
  const foreignMove = await foreignDoor.ask({ action: 'duplicate_ad', client_id: GID, ad_id: '120252377105250524', target_ad_set_id: 'adset-foreign', why })
  check('THE DOOR REFUSES A TARGET AD SET IN ANOTHER ACCOUNT', [foreignMove.status, /does not belong/.test(foreignMove.body.error), foreignDoor.tables.bot_actions.length], [400, true, 0])

  const callDup = door()
  const callDupDry = await callDup.ask({ action: 'duplicate_ad', client_id: GID, ad_id: 'website', cta_type: 'CALL_NOW', phone: '555-555-0123', why, dry_run: true })
  check('DUPLICATE_AD CALL_NOW WITH A PHONE PASSES THE E.164 NUMBER AND WRITES NOTHING', [
    callDupDry.status, callDupDry.body.dry_run, callDup.calls.find((c) => c.body?.action === 'copy_published_ad').body.phone, callDup.calls.find((c) => c.body?.action === 'copy_published_ad').body.cta_type, callDup.tables.bot_actions.length,
  ], [200, true, '+15555550123', 'CALL_NOW', 0])
  const callDupMissing = door()
  const callDupNoPhone = await callDupMissing.ask({ action: 'duplicate_ad', client_id: GID, ad_id: 'website', cta_type: 'CALL_NOW', why, dry_run: true })
  check('DUPLICATE_AD CALL_NOW WITH NO PHONE AND NO STORED PHONE FAILS THE DRY RUN', [
    callDupNoPhone.status, /phone/i.test(callDupNoPhone.body.error || ''), callDupMissing.calls.filter((c) => c.body?.action === 'copy_published_ad').length, callDupMissing.tables.bot_actions.length,
  ], [400, true, 0, 0])

  const copyDoor = door()
  const copyDryDoor = await copyDoor.ask({ action: 'update_ad_copy', client_id: GID, ad_id: 'three', primary_texts: ['New 1'], why, dry_run: true })
  const copyStringDoor = door()
  const copyStringDry = await copyStringDoor.ask({ action: 'update_ad_copy', client_id: GID, ad_id: 'three', primary_texts: ['New 1'], why, dry_run: 'true' })
  const copyLiveDoor = door()
  const copyLiveAsk = await copyLiveDoor.ask({ action: 'update_ad_copy', client_id: GID, ad_id: 'three', headlines: ['New head'], why })
  check('THE DOOR UPDATE_AD_COPY DRY RUN WRITES NOTHING, AND A REAL RUN LOGS THE OLD CREATIVE', [
    copyDryDoor.status, copyDryDoor.body.dry_run, copyDryDoor.body.ads[0].primary_texts_after, copyDoor.tables.bot_actions.length,
    copyDoor.calls.filter((c) => c.body?.action === 'update_ad_copy' && c.body.dry_run !== true).length,
    copyStringDry.status, copyStringDry.body.dry_run, copyStringDoor.tables.bot_actions.length,
    copyStringDoor.calls.filter((c) => c.body?.action === 'update_ad_copy' && c.body.dry_run !== true).length,
    copyLiveAsk.status, copyLiveDoor.tables.bot_actions[0].kind, copyLiveDoor.tables.bot_actions[0].before.creative_id,
    undoOf({ ...copyLiveDoor.tables.bot_actions[0], client_id: GID }).label,
  ], [200, true, ['New 1'], 0, 0, 200, true, 0, 0, 200, 'update_ad_copy', 'crthree', 'Put the previous words back'])

  const ctaDoor = door()
  const ctaDry = await ctaDoor.ask({ action: 'update_ad_cta', client_id: GID, ad_id: 'website', cta_type: 'SHOP_NOW', why, dry_run: true })
  const ctaStringDoor = door()
  const ctaStringDry = await ctaStringDoor.ask({ action: 'update_ad_cta', client_id: GID, ad_id: 'website', cta_type: 'SHOP_NOW', why, dry_run: 'true' })
  const ctaBad = await door().ask({ action: 'update_ad_cta', client_id: GID, ad_id: 'website', cta_type: 'APPLY_NOW', why, dry_run: true })
  check('THE DOOR UPDATE_AD_CTA DRY RUN WRITES NOTHING AND A BAD BUTTON IS REFUSED', [
    ctaDry.status, ctaDry.body.dry_run, ctaDry.body.ads[0].cta_type_after, ctaDoor.tables.bot_actions.length,
    ctaStringDry.status, ctaStringDry.body.dry_run, ctaStringDoor.tables.bot_actions.length,
    ctaStringDoor.calls.filter((c) => c.body?.action === 'update_ad_cta' && c.body.dry_run !== true).length,
    ctaBad.status, /website ad/.test(ctaBad.body.error || ctaBad.body.refused?.[0]?.error || ctaBad.body.ads?.[0]?.error || ''),
  ], [200, true, 'SHOP_NOW', 0, 200, true, 0, 0, 200, true])

  const pausedCopy = door()
  pausedCopy.tables.clients[0].paused_at = new Date().toISOString()
  const heldCopy = await pausedCopy.ask({ action: 'update_ad_copy', client_id: GID, ad_id: 'three', primary_texts: ['New 1'], why })
  const noReins = door()
  noReins.tables.clients[0].bot_full_meta = false
  const shutCopy = await noReins.ask({ action: 'update_ad_copy', client_id: GID, ad_id: 'three', primary_texts: ['New 1'], why })
  const noTick = door()
  noTick.tables.bot_keys[0].act_limits = { run_meta_ads: false, max_per_day: 40 }
  const unticked = await noTick.ask({ action: 'update_ad_cta', client_id: GID, ad_id: 'website', cta_type: 'SHOP_NOW', why })
  const noWhy = await door().ask({ action: 'update_ad_copy', client_id: GID, ad_id: 'three', primary_texts: ['New 1'] })
  check('GATING IS UNCHANGED FOR THE NEW WRITES', [
    heldCopy.status, /paused/.test(heldCopy.body.error), pausedCopy.calls.filter((c) => c.body?.action === 'update_ad_copy').length,
    shutCopy.status, noReins.calls.filter((c) => c.body?.action === 'update_ad_copy').length,
    unticked.status, noWhy.status, /why/.test(noWhy.body.error),
  ], [400, true, 0, 403, 0, 403, 400, true])

  check('THE DOCS NAME THE THREE CALLS', [
    /swap_ad_lead_form/.test(read('docs/bot-door.md')),
    /duplicate_ad/.test(read('docs/bot-door.md')),
    /ad_media/.test(read('docs/bot-door.md')),
    /swap_ad_lead_form/.test(read('src/lib/agentGuide.js')),
    /update_ad_copy/.test(read('docs/bot-door.md')),
    /update_ad_cta/.test(read('docs/bot-door.md')),
    /cta_type. defaults to .LEARN_MORE/.test(read('docs/bot-door.md')),
    /source button stays when it is a website button/.test(read('docs/bot-door.md')),
  ], [true, true, true, true, true, true, false, true])
}

console.log(failures === 0 ? '\nAll ad lead form swap checks pass' : `\n${failures} FAILED`)
process.exit(failures ? 1 : 0)
