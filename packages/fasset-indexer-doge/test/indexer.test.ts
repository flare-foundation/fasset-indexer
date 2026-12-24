import assert from "node:assert/strict"
import { describe, before, beforeEach, after, it } from "mocha"
import { FAssetType } from "fasset-indexer-core"
import { getVar, type ORM } from "fasset-indexer-core/orm"
import { UnderlyingBlock, UnderlyingReference, UnderlyingTransaction } from "fasset-indexer-core/entities"
import { DogeIndexer } from "../src/indexer/indexer"
import { FakeChain, createTestContext, createTestOrm, resetDatabase } from "./fixtures/context"
import type { IDogeTx } from "../src/client/interface"


const REFERENCE = '4642505266410001' + '00'.repeat(23) + '2a'
const hash = (c: string) => c.repeat(64)

function fundingTx(txid: string, scriptPubKey: object): IDogeTx {
  return { txid, hash: txid, vin: [], vout: [{ value: 1, n: 0, scriptPubKey }] } as unknown as IDogeTx
}

function referenceTx(txid: string, vin: object): IDogeTx {
  return {
    txid, hash: txid, vin: [vin],
    vout: [{ value: 0, n: 0, scriptPubKey: { asm: `OP_RETURN ${REFERENCE}`, hex: `6a20${REFERENCE}`, type: 'nulldata' } }]
  } as unknown as IDogeTx
}

describe("doge/btc indexer", () => {
  let orm: ORM
  let chain: FakeChain
  let indexer: DogeIndexer

  before(async () => {
    orm = await createTestOrm()
  })

  beforeEach(async () => {
    await resetDatabase(orm)
    chain = new FakeChain()
    indexer = new DogeIndexer(createTestContext(orm, chain))
  })

  after(async () => {
    await orm.close(true)
  })

  const count = (entity: typeof UnderlyingBlock | typeof UnderlyingReference | typeof UnderlyingTransaction) =>
    orm.em.fork().count(entity, {})

  const firstUnhandledBlock = async () =>
    Number((await getVar(orm.em.fork(), 'firstUnhandledDogeBlock'))?.value)

  describe("reorgs", () => {

    it("should purge an orphaned block that holds a payment reference", async () => {
      const funding = fundingTx(hash('1'), { type: 'pubkeyhash', addresses: ['DSender'] })
      chain.setBlock(99, hash('9'), [funding])
      chain.setBlock(100, hash('a'), [referenceTx(hash('2'), { txid: funding.txid, vout: 0 })])
      await indexer.run(99)
      assert.equal(await count(UnderlyingReference), 1)
      // block 100 is orphaned by an empty block
      chain.setBlock(100, hash('b'), [])
      await indexer.run(100)
      const block = await orm.em.fork().findOneOrFail(UnderlyingBlock, { height: 100 })
      assert.equal(block.hash, hash('b'))
      assert.equal(await count(UnderlyingReference), 0)
      assert.equal(await count(UnderlyingTransaction), 0)
    })

    it("should index a transaction again when it is re-mined in the replacement block", async () => {
      const funding = fundingTx(hash('1'), { type: 'pubkeyhash', addresses: ['DSender'] })
      const payment = referenceTx(hash('2'), { txid: funding.txid, vout: 0 })
      chain.setBlock(99, hash('9'), [funding])
      chain.setBlock(100, hash('a'), [payment])
      await indexer.run(99)
      chain.setBlock(100, hash('b'), [payment])
      await indexer.run(100)
      const references = await orm.em.fork().find(UnderlyingReference, {}, { populate: ['block', 'transaction'] })
      assert.equal(references.length, 1)
      const [reference] = references
      assert.equal(reference.block.hash, hash('b'))
      assert.equal(reference.transaction.hash, payment.hash)
    })
  })

  describe("block and cursor", () => {

    it("should not keep a block whose cursor update failed, and index it cleanly on retry", async () => {
      chain.setBlock(100, hash('a'), [])
      // simulate a crash between storing the block and saving the cursor: every cursor write fails
      const connection = orm.em.getConnection()
      await connection.execute(`create or replace function fail_var_write() returns trigger as $$
        begin raise exception 'simulated crash while saving the cursor'; end $$ language plpgsql`)
      await connection.execute(`create trigger fail_var_write before insert or update on "var"
        for each row execute function fail_var_write()`)
      try {
        await assert.rejects(indexer.run(100), /simulated crash while saving the cursor/)
      } finally {
        await connection.execute(`drop trigger if exists fail_var_write on "var"`)
      }
      assert.equal(await count(UnderlyingBlock), 0)
      await indexer.run(100)
      assert.equal(await count(UnderlyingBlock), 1)
      assert.equal(await firstUnhandledBlock(), 101)
    })
  })

  describe("payment senders", () => {

    it("should tag payment references as FDOGE", async () => {
      const funding = fundingTx(hash('1'), { type: 'pubkeyhash', addresses: ['DSender'] })
      chain.setBlock(100, hash('a'), [funding, referenceTx(hash('2'), { txid: funding.txid, vout: 0 })])
      await indexer.run(100)
      const references = await orm.em.fork().find(UnderlyingReference, {})
      assert.equal(references.length, 1)
      assert.equal(references[0].fasset, FAssetType.FDOGE)
    })

    it("should read the sender from a single address field (Bitcoin Core 22 and later)", async () => {
      const funding = fundingTx(hash('1'), { type: 'witness_v0_keyhash', address: 'bc1qsender' })
      chain.setBlock(100, hash('a'), [funding, referenceTx(hash('2'), { txid: funding.txid, vout: 0 })])
      await indexer.run(100)
      const references = await orm.em.fork().find(UnderlyingReference, {}, { populate: ['address'] })
      assert.equal(references.length, 1)
      const [reference] = references
      assert.equal(reference.address.text, 'bc1qsender')
    })

    it("should skip a reference whose sender spends an output without an address", async () => {
      const funding = fundingTx(hash('1'), { asm: 'OP_TRUE', hex: '51', type: 'nonstandard' })
      chain.setBlock(100, hash('a'), [funding, referenceTx(hash('2'), { txid: funding.txid, vout: 0 })])
      await indexer.run(100)
      assert.equal(await count(UnderlyingReference), 0)
      assert.equal(await firstUnhandledBlock(), 101)
    })

    it("should skip a reference in a coinbase transaction", async () => {
      chain.setBlock(100, hash('a'), [referenceTx(hash('2'), { coinbase: '03a08601', sequence: 4294967295 })])
      await indexer.run(100)
      assert.equal(await count(UnderlyingReference), 0)
      assert.equal(await firstUnhandledBlock(), 101)
    })
  })
})
