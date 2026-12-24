/**
 * Ways the destination can misbehave while its screen still says "Saved".
 * Controls are harmless differences that a careless checker would reject.
 */
export const FAULTS = {
  none: 'Everything works.',

  // Controls: the campaign is right, but it does not look identical to the request.
  reordered_filters: 'Filters are stored in a different order.',
  normalized_values: 'Text is lower-cased and numbers gain thousands separators.',
  slow_commit: 'The save is accepted, then takes 0.9 s to appear.',
  coworker_edit: 'A person edits an unrelated campaign during the run.',

  // Failures: the screen says saved, the destination says otherwise.
  silent_save_failure: 'The save returns success and stores nothing.',
  wrong_operator: '"# Employees >= 1000" is stored as "is 1000+".',
  dropped_filter: 'The last filter is lost on save.',
  duplicate_on_retry: 'Create succeeds but reports a timeout, inviting a second click.',
  session_expired: 'The session lapses; saves return a login page with status 200.',
  wrong_target: 'The save lands on a different, existing campaign.',
  unexpected_activation: 'Saving a draft also sets it live.',
  quota_eviction: 'The plan is full, so creating a campaign deletes the oldest one.',
  engine_divergence: 'The API reports every filter; the sending engine is missing one.',

  // Evidence problems: the campaign may be fine, but it cannot be confirmed.
  stale_read: 'The read API keeps serving data from before the run.',
  read_api_down: 'The read API returns 503.',
} as const
export type Fault = keyof typeof FAULTS
export const FAULT_NAMES = Object.keys(FAULTS) as Fault[]
