// dry_run is boolean true, matching the other Bot door and meta-manage
// actions. The string "true" is also a dry run: a caller who sent that
// string meant a dry run, not a real write.

export function isDryRun(value) {
  if (value === true) return true
  return typeof value === 'string' && value.trim().toLowerCase() === 'true'
}
