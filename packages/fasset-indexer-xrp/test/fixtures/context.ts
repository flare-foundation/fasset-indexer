import { ConfigLoader } from "fasset-indexer-core"
import { createOrm, type ORM } from "fasset-indexer-core/orm"
import { XrpContext } from "../../src/context"
import type { XrpClient } from "../../src/client/xrp-client"


// Same postgres as the core suite: .devcontainer/compose.yaml sets the TEST_DB_* variables.
class TestConfigLoader extends ConfigLoader {
  protected override get dbType(): string { return 'postgres' }
  protected override get dbName(): string { return process.env.TEST_DB_NAME ?? 'fasset_indexer_test' }
  protected override get dbHost(): string { return process.env.TEST_DB_HOST ?? 'localhost' }
  protected override get dbPort(): number { return parseInt(process.env.TEST_DB_PORT ?? '5432', 10) }
  protected override get dbUser(): string { return process.env.TEST_DB_USER ?? 'fasset' }
  protected override get dbPass(): string { return process.env.TEST_DB_PASSWORD ?? 'fasset' }
}

export async function createTestOrm(): Promise<ORM> {
  return createOrm(new TestConfigLoader().dbConfig, 'recreate')
}

// the indexer under test is handed ledgers directly, so it never calls the rpc
export function createTestContext(orm: ORM): XrpContext {
  return new XrpContext({} as XrpClient, orm, 'xrp')
}

export async function resetDatabase(orm: ORM): Promise<void> {
  const tables = Object.values(orm.getMetadata().getAll())
    .filter(meta => !meta.abstract && !meta.embeddable && !meta.virtual)
    .map(meta => meta.tableName)
    .filter(name => name != null)
  const quoted = [...new Set(tables)].map(name => `"${name}"`)
  await orm.em.getConnection().execute(`TRUNCATE TABLE ${quoted.join(', ')} RESTART IDENTITY CASCADE`)
}
