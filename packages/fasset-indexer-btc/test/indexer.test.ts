import assert from "node:assert/strict"
import { describe, before, beforeEach, after, it } from "mocha"
import { ConfigLoader, FAssetType } from "fasset-indexer-core"
import { createOrm, type ORM } from "fasset-indexer-core/orm"
import { UnderlyingReference, UnderlyingTransaction } from "fasset-indexer-core/entities"
import { BtcIndexer } from "../src/indexer/indexer"
import { BtcContext } from "../src/context"
import type { BtcClient } from "../src/client/btc-client"


// Same postgres as the core suite: .devcontainer/compose.yaml sets the TEST_DB_* variables.
class TestConfigLoader extends ConfigLoader {
  protected override get dbType(): string { return 'postgres' }
  protected override get dbName(): string { return process.env.TEST_DB_NAME ?? 'fasset_indexer_test' }
  protected override get dbHost(): string { return process.env.TEST_DB_HOST ?? 'localhost' }
  protected override get dbPort(): number { return parseInt(process.env.TEST_DB_PORT ?? '5432', 10) }
  protected override get dbUser(): string { return process.env.TEST_DB_USER ?? 'fasset' }
  protected override get dbPass(): string { return process.env.TEST_DB_PASSWORD ?? 'fasset' }
}

const REFERENCE = '4642505266410001' + '00'.repeat(23) + '2a'
const hash = (c: string) => c.repeat(64)

// one block at height 100: a funding transaction and a segwit payment carrying a reference,
// whose wtxid (`hash`) differs from its txid as it does for every segwit transaction
function chainWithOneReference(): BtcClient {
  const funding = { txid: hash('1'), hash: hash('1'), vin: [],
    vout: [{ value: 1, n: 0, scriptPubKey: { type: 'witness_v0_keyhash', address: 'bc1qsender' } }] }
  const payment = { txid: hash('2'), hash: hash('3'), vin: [{ txid: funding.txid, vout: 0 }],
    vout: [{ value: 0, n: 0, scriptPubKey: { asm: `OP_RETURN ${REFERENCE}`, hex: `6a20${REFERENCE}`, type: 'nulldata' } }] }
  const txs = new Map<string, object>([[funding.txid, funding], [payment.txid, payment]])
  const block = { hash: hash('a'), height: 100, time: 1_700_000_100, tx: [funding.txid, payment.txid] }
  const client = {
    blockHeight: async () => 100,
    blockHash: async (height: number) => height === 100 ? block.hash : null,
    block: async (id: number | string) => (id === 100 || id === block.hash) ? block : null,
    transaction: async (txid: string) => txs.get(txid) ?? null
  }
  return client as unknown as BtcClient
}

describe("btc indexer", () => {
  let orm: ORM

  before(async () => {
    orm = await createOrm(new TestConfigLoader().dbConfig, 'recreate')
  })

  beforeEach(async () => {
    const tables = Object.values(orm.getMetadata().getAll())
      .filter(meta => !meta.abstract && !meta.embeddable && !meta.virtual)
      .map(meta => `"${meta.tableName}"`)
    await orm.em.getConnection().execute(`TRUNCATE TABLE ${[...new Set(tables)].join(', ')} RESTART IDENTITY CASCADE`)
  })

  after(async () => {
    await orm.close(true)
  })

  it("should tag payment references as FBTC", async () => {
    const context = new BtcContext(chainWithOneReference(), orm, 'firstUnhandledBtcBlock', 'minBtcBlockNumber', 'btc')
    await new BtcIndexer(context).run(100)
    const references = await orm.em.fork().find(UnderlyingReference, {})
    assert.equal(references.length, 1)
    assert.equal(references[0].fasset, FAssetType.FBTC)
  })

  it("should store a segwit payment under its txid, not its wtxid", async () => {
    // FDC proofs and redemption confirmations name a payment by txid
    const context = new BtcContext(chainWithOneReference(), orm, 'firstUnhandledBtcBlock', 'minBtcBlockNumber', 'btc')
    await new BtcIndexer(context).run(100)
    const transactions = await orm.em.fork().find(UnderlyingTransaction, {})
    assert.deepEqual(transactions.map(tx => tx.hash), [hash('2')])
  })
})
