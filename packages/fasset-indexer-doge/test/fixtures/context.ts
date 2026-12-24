import { ConfigLoader } from "fasset-indexer-core"
import { createOrm, type ORM } from "fasset-indexer-core/orm"
import { DogeContext } from "../../src/context"
import type { DogeClient } from "../../src/client/doge-client"
import type { IDogeBlock, IDogeTx } from "../../src/client/interface"


// Same postgres as the core suite: .devcontainer/compose.yaml sets the TEST_DB_* variables.
class TestConfigLoader extends ConfigLoader {
  protected override get dbType(): string { return 'postgres' }
  protected override get dbName(): string { return process.env.TEST_DB_NAME ?? 'fasset_indexer_test' }
  protected override get dbHost(): string { return process.env.TEST_DB_HOST ?? 'localhost' }
  protected override get dbPort(): number { return parseInt(process.env.TEST_DB_PORT ?? '5432', 10) }
  protected override get dbUser(): string { return process.env.TEST_DB_USER ?? 'fasset' }
  protected override get dbPass(): string { return process.env.TEST_DB_PASSWORD ?? 'fasset' }
}

/** An in-memory chain standing in for the dogecoind/bitcoind RPC; tests edit it to simulate reorgs. */
export class FakeChain {
  blocks = new Map<number, IDogeBlock>()
  txs = new Map<string, IDogeTx>()

  get height(): number {
    return Math.max(...this.blocks.keys())
  }

  setBlock(height: number, hash: string, txs: IDogeTx[]): void {
    for (const tx of txs) this.txs.set(tx.txid, tx)
    this.blocks.set(height, { hash, height, time: 1_700_000_000 + height, tx: txs.map(tx => tx.txid) } as IDogeBlock)
  }

  get provider(): DogeClient {
    const client = {
      blockHeight: async () => this.height,
      blockHash: async (height: number) => this.blocks.get(height)?.hash ?? null,
      block: async (id: number | string) => (typeof id === 'number'
        ? this.blocks.get(id)
        : [...this.blocks.values()].find(block => block.hash === id)) ?? null,
      // bitcoind answers an unknown txid with result: null
      transaction: async (txid: string) => this.txs.get(txid) ?? null
    }
    return client as unknown as DogeClient
  }
}

export async function createTestOrm(): Promise<ORM> {
  return createOrm(new TestConfigLoader().dbConfig, 'recreate')
}

export function createTestContext(orm: ORM, chain: FakeChain): DogeContext {
  return new DogeContext(chain.provider, orm, 'firstUnhandledDogeBlock', 'minDogeBlockNumber', 'doge')
}

export async function resetDatabase(orm: ORM): Promise<void> {
  const tables = Object.values(orm.getMetadata().getAll())
    .filter(meta => !meta.abstract && !meta.embeddable && !meta.virtual)
    .map(meta => meta.tableName)
    .filter(name => name != null)
  const quoted = [...new Set(tables)].map(name => `"${name}"`)
  await orm.em.getConnection().execute(`TRUNCATE TABLE ${quoted.join(', ')} RESTART IDENTITY CASCADE`)
}
