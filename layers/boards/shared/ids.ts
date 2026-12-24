import { Schema } from 'effect'

/**
 * Every card has a UUIDv7 id, chosen by the client so queued ops can target cards the server
 * has not confirmed yet. Boards are cards of type `board`, so `BoardId` is an alias.
 */
export const CardId = Schema.String.pipe(
  Schema.check(Schema.isUUID(7)),
  Schema.brand('CardId')
)
export type CardId = typeof CardId.Type

export const BoardId = CardId
export type BoardId = CardId

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')

/** RFC 9562 UUIDv7: 48-bit unix ms timestamp, then random bits. */
export const makeCardId = (now: number = Date.now()): CardId => {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  let ts = now
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ts % 256
    ts = Math.floor(ts / 256)
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const h = hex(bytes)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` as CardId
}
