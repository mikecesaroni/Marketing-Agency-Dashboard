// The app, the morning brief and the checks all use the same rules the
// nightly sync uses. The rules live next to that function so the deploy
// can import them without a bundler.
export {
  CALL_SECONDS,
  CONTACT_GRACE_MS,
  META_CALL_NOTE,
  callWindow,
  contactBlocksCall,
  googleLoginHeaders,
  leadSplit,
  nyDate,
  permissionRecord,
  phoneDigits,
  qualifyGhlCall,
  qualifyGoogleCall,
  toE164,
} from '../../supabase/functions/sync-call-leads/rules.js'
