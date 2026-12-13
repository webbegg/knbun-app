// The live-update shapes moved to core once more than one layer sends them; issues code
// keeps importing them from here.
export { eventForClient, parseLiveChange } from '#layers/core/shared/realtime'
export type { IssueChange, IssueEvent, LiveChange, LiveEvent } from '#layers/core/shared/realtime'
