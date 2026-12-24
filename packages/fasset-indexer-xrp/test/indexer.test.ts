import assert from "node:assert/strict"
import { describe, before, beforeEach, after, it } from "mocha"
import type { ORM } from "fasset-indexer-core/orm"
import { UnderlyingTransaction } from "fasset-indexer-core/entities"
import { XrpIndexer } from "../src/indexer/xrp-indexer"
import { createTestContext, createTestOrm, resetDatabase } from "./fixtures/context"
import type { IXrpBlock, IXrpTransaction } from "../src/client/interface"


const AGENT = 'rAgentUnderlyingAddress1111111111'
const SENDER = 'rSenderAddress111111111111111111'
const TF_PARTIAL_PAYMENT = 0x00020000

// processBlock is what turns a fetched ledger into rows; drive it without the run loop's block windows
class TestXrpIndexer extends XrpIndexer {
  async index(block: IXrpBlock): Promise<void> {
    await this.processBlock(block)
  }
}

function payment(hash: string, fields: Partial<IXrpTransaction> & Record<string, unknown>): IXrpTransaction {
  return {
    TransactionType: 'Payment', Account: SENDER, Destination: AGENT, Fee: '12', Sequence: 1,
    hash, ledger_index: 100, date: 0, ...fields
  } as unknown as IXrpTransaction
}

describe("xrp indexer", () => {
  let orm: ORM
  let indexer: TestXrpIndexer

  before(async () => {
    orm = await createTestOrm()
  })

  beforeEach(async () => {
    await resetDatabase(orm)
    indexer = new TestXrpIndexer(createTestContext(orm), 'firstUnhandledXrpBlock', 'minXrpBlockNumber', [AGENT])
  })

  after(async () => {
    await orm.close(true)
  })

  const storedValue = async (hash: string) =>
    (await orm.em.fork().findOneOrFail(UnderlyingTransaction, { hash })).value

  const index = (transactions: IXrpTransaction[]) =>
    indexer.index({ ledger_hash: 'A'.repeat(64), ledger_index: 100, close_time: 0, transactions })

  describe("payment values", () => {

    it("should store what a partial payment delivered, not its Amount", async () => {
      // Amount is only the most a partial payment may deliver: anyone can send 1 drop claiming 1e17
      await index([payment('1'.repeat(64), {
        Amount: '100000000000000000', Flags: TF_PARTIAL_PAYMENT,
        metaData: { TransactionResult: 'tesSUCCESS', delivered_amount: '1', DeliveredAmount: '1' }
      })])
      assert.equal(await storedValue('1'.repeat(64)), 1n)
    })

    it("should fall back to the DeliveredAmount metadata field", async () => {
      await index([payment('2'.repeat(64), {
        Amount: '5000000', Flags: TF_PARTIAL_PAYMENT,
        metaData: { TransactionResult: 'tesSUCCESS', DeliveredAmount: '1234' }
      })])
      assert.equal(await storedValue('2'.repeat(64)), 1234n)
    })

    it("should store Amount for a payment that is not partial", async () => {
      await index([payment('3'.repeat(64), {
        Amount: '25000000', Flags: 0, metaData: { TransactionResult: 'tesSUCCESS' }
      })])
      assert.equal(await storedValue('3'.repeat(64)), 25000000n)
    })
  })
})
