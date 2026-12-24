import { createRequire } from "node:module"


// node-postgres returns int8 (bigint) as a string, since it can exceed Number.MAX_SAFE_INTEGER.
// The orm converts its own reads, but the api reads timestamps, request ids and counts through raw
// sql, which bypasses it. Every int8 the indexer stores (ids, unix timestamps, block numbers, counts)
// stays far below 2^53, so it is read as a number; a larger value throws rather than lose precision.

interface PgTypes {
  setTypeParser(oid: number, parse: (value: string) => unknown): void
}

const INT8_OID = 20

let registered = false

export function readInt8AsNumber(): void {
  if (registered) return
  // the pg instance @mikro-orm/postgresql connects with: its type overrides fall back to these parsers
  const requireFromDriver = createRequire(require.resolve("@mikro-orm/postgresql"))
  const { types } = requireFromDriver("pg") as { types: PgTypes }
  types.setTypeParser(INT8_OID, (value: string) => {
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed)) {
      throw new Error(`int8 value ${value} is outside Number.MAX_SAFE_INTEGER`)
    }
    return parsed
  })
  registered = true
}
