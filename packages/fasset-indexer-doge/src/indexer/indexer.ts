import { FAssetType } from "fasset-indexer-core"
import { getVar, setVar, type EntityManager, findOrCreateEntity } from "fasset-indexer-core/orm"
import { UnderlyingBlock, UnderlyingAddress, UnderlyingReference, UnderlyingTransaction } from "fasset-indexer-core/entities"
import { PaymentReference } from "fasset-indexer-core/utils"
import { logger } from "fasset-indexer-core/logger"
import { DogeDeforker } from "./deforker"
import type { IDogeBlock, IDogeTx, IDogeVout } from "../client/interface"
import type { DogeContext } from "../context"


export class DogeIndexer {
  public readonly deforker: DogeDeforker

  constructor(public readonly context: DogeContext) {
    this.deforker = new DogeDeforker(context)
  }

  // the FAsset whose payment references this chain carries; the BTC indexer reuses this class
  protected get fasset(): FAssetType {
    return FAssetType.FDOGE
  }

  async run(startBlock?: number) {
    return await this.runHistoric(startBlock)
  }

  async runHistoric(startBlock?: number, endBlock?: number) {
    await this.deforker.defork()
    await this.runHistoricWithoutDefork(startBlock, endBlock)
  }

  async runHistoricWithoutDefork(startBlock?: number, endBlock?: number) {
    const firstUnhandledBlock = await this.firstUnhandledBlock(startBlock)
    if (startBlock === undefined || firstUnhandledBlock > startBlock) {
      startBlock = firstUnhandledBlock
    }
    const lastBlockToHandle = await this.lastBlockToHandle()
    if (endBlock === undefined || endBlock > lastBlockToHandle) {
      endBlock = lastBlockToHandle
    }
    for (let i = startBlock; i <= endBlock; i += 1) {
      const blockhash = await this.context.provider.blockHash(i)
      const block = await this.context.provider.block(blockhash)
      await this.processBlock(block)
      logger.info(`${this.context.chainName} indexer processed block height ${i}`)
    }
  }

  async firstUnhandledBlock(startBlock?: number): Promise<number> {
    const block = await getVar(this.context.orm.em.fork(), this.context.firstUnhandledBlockDbKey)
    return (block !== null ? Number(block.value!) : startBlock) ?? await this.minBlock()
  }

  async lastBlockToHandle(): Promise<number> {
    return this.context.provider.blockHeight()
  }

  async minBlock(): Promise<number> {
    const fromDb = await getVar(this.context.orm.em.fork(), this.context.minBlockNumberDbKey)
    if (fromDb?.value != null) return Number(fromDb.value)
    throw new Error(`No min ${this.context.chainName} block number found for in the database`)
  }

  // The block and the cursor past it commit together: a crash between two separate commits left
  // a stored block behind an unadvanced cursor, and storing it again failed on every retry.
  protected async processBlock(block: IDogeBlock): Promise<void> {
    await this.context.orm.em.transactional(async em => {
      const blockEnt = await this.storeDogeBlock(em, block)
      for (const tx of block.tx) {
        await this.processTx(em, tx, blockEnt)
      }
      await setVar(em, this.context.firstUnhandledBlockDbKey, (block.height + 1).toString())
    })
  }

  protected async processTx(em: EntityManager, txhash: string, block: UnderlyingBlock): Promise<void> {
    const tx = await this.context.provider.transaction(txhash)
    for (const vout of tx.vout) {
      const reference = this.extractReference(vout)
      if (reference == null) continue
      const sender = await this.extractTransactionSender(tx)
      if (sender == null) {
        logger.warn(`${this.context.chainName} indexer skipped reference ${reference} in tx ${tx.txid}: sender has no address`)
        break
      }
      const address = await findOrCreateEntity(em, UnderlyingAddress, { text: sender })
      await this.storeVoutReference(em, reference, tx, address, block)
      break
    }
  }

  private async storeDogeBlock(em: EntityManager, dogeBlock: IDogeBlock): Promise<UnderlyingBlock> {
    return em.create(UnderlyingBlock, { hash: dogeBlock.hash, height: dogeBlock.height, timestamp: dogeBlock.time })
  }

  private async storeVoutReference(
    em: EntityManager, reference: string, transaction: IDogeTx,
    address: UnderlyingAddress, block: UnderlyingBlock
  ): Promise<UnderlyingReference> {
    // txid, not hash: for a segwit transaction `hash` is the wtxid, while FDC proofs and
    // redemption confirmations name the payment by txid (for dogecoin the two are equal)
    const _transaction = await findOrCreateEntity(em, UnderlyingTransaction, {
      hash: transaction.txid, block, value: BigInt(0), source: address
    })
    return em.create(UnderlyingReference, {
      fasset: this.fasset, reference, transaction: _transaction, address, block
    })
  }

  private extractReference(vout: IDogeVout): string | null {
    const candidate = vout?.scriptPubKey?.asm
    if (typeof candidate !== 'string' || !candidate.startsWith('OP_RETURN ')) {
      return null
    }
    const formattedReference = `0x${candidate.slice(10)}`
    const isValid = PaymentReference.isValid(formattedReference)
    return isValid ? formattedReference : null
  }

  // The sender is the address of the output spent by the first input, or null when there is
  // none: a coinbase input spends nothing, and nonstandard or bare multisig outputs have no address.
  private async extractTransactionSender(tx: IDogeTx): Promise<string | null> {
    const vin = tx.vin[0]
    if (vin?.txid == null || vin.vout == null) return null
    const funding = await this.context.provider.transaction(vin.txid)
    if (funding == null) {
      // a real input's funding transaction must exist; a missing one is an RPC problem (e.g. no txindex), so retry
      throw new Error(`${this.context.chainName} transaction ${vin.txid} spent by ${tx.txid} not found`)
    }
    const scriptPubKey = funding.vout[vin.vout]?.scriptPubKey
    return scriptPubKey?.address ?? scriptPubKey?.addresses?.[0] ?? null
  }
}