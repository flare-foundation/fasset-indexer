import { execFile } from "node:child_process"
import { readFileSync } from "fs"
import { resolve } from "node:path"
import { promisify } from "node:util"
import { describe, before, beforeEach, after, it } from "mocha"
import { use, expect } from "chai"
import chaiAsPromised from "chai-as-promised"
import { FAssetType } from "../src"
import * as Entities from "../src/orm/entities"
import { EVENTS } from "../src/config/constants"
import { Context } from "../src/context/context"
import { pendingDataMigrations } from "../src/orm/data-migrations"
import { EventStorer } from "../src/indexer/eventlib/store-logic/event-storer"
import { EventFixture } from "./fixtures/events/event"
import { TestConfigLoader } from "./fixtures/config"
import { createTestContext, resetDatabase } from "./fixtures/db"
import type { EntityManager } from "@mikro-orm/knex"

use(chaiAsPromised)

const ASSET_MANAGER_FXRP = "AssetManager_FTestXRP"
const DESTROYED_VAULTS = "002-destroyed-agent-vaults"
const FAILED_XRP_PAYMENTS = "003-failed-xrp-payment-values"
const JOB = resolve(__dirname, "../src/run/run-data-migrations.ts")

function sql(file: string): string {
  return readFileSync(resolve(__dirname, "../migrations", `${file}.sql`), "utf8")
}

function createAgentVaultInfo(em: EntityManager, agentVault: Entities.AgentVault): void {
  em.create(Entities.AgentVaultInfo, {
    agentVault, status: 0, publiclyAvailable: true, freeCollateralLots: 0n,
    totalVaultCollateralWei: 0n, freeVaultCollateralWei: 0n, vaultCollateralRatioBIPS: 0n,
    totalPoolCollateralNATWei: 0n, freePoolCollateralNATWei: 0n, poolCollateralRatioBIPS: 0n,
    totalAgentPoolTokensWei: 0n, freeAgentPoolTokensWei: 0n,
    mintedUBA: 0n, reservedUBA: 0n, redeemingUBA: 0n, poolRedeemingUBA: 0n, dustUBA: 0n,
    liquidationStartTimestamp: 0, maxLiquidationAmountUBA: 0n,
    liquidationPaymentFactorVaultBIPS: 0n, liquidationPaymentFactorPoolBIPS: 0n,
    underlyingBalanceUBA: 0n, requiredUnderlyingBalanceUBA: 0n, freeUnderlyingBalanceUBA: 0n
  })
}

describe("data backfills", () => {
  let context: Context
  let fixture: EventFixture
  let storer: EventStorer

  before(async () => {
    context = await createTestContext()
  })

  beforeEach(async () => {
    await resetDatabase(context.orm)
    fixture = new EventFixture(context.orm)
    storer = new EventStorer(context.orm, context)
  })

  after(async () => {
    await context.orm.close(true)
  })

  async function execute(query: string): Promise<void> {
    await context.orm.em.getConnection().execute(query)
  }

  describe("destroyed agent vaults", () => {

    // Before the AgentDestroyed fix the handler only recorded the event: the vault
    // kept destroyed = false and its AgentVaultInfo. Store the event with today's
    // handler, then put back what the old one left behind.
    async function destroyLikeBeforeTheFix(): Promise<string> {
      const [vault] = await fixture.storeInitialAgents(FAssetType.FXRP)
      const assetManager = context.requireContractAddress(ASSET_MANAGER_FXRP)
      const event = await fixture.generateEvent(EVENTS.ASSET_MANAGER.AGENT_VAULT_DESTROYED, assetManager)
      expect(await storer.processEvent(event)).to.equal(true)
      const em = context.orm.em.fork()
      const stored = await em.findOneOrFail(Entities.AgentVault, { address: { hex: vault.address.hex } })
      stored.destroyed = false
      createAgentVaultInfo(em, stored)
      await em.flush()
      return vault.address.hex
    }

    async function liveVault(): Promise<string> {
      const [vault] = await fixture.storeInitialAgents(FAssetType.FXRP)
      const em = context.orm.em.fork()
      createAgentVaultInfo(em, await em.findOneOrFail(Entities.AgentVault, { address: { hex: vault.address.hex } }))
      await em.flush()
      return vault.address.hex
    }

    async function state(hex: string): Promise<{ destroyed: boolean, info: number }> {
      const em = context.orm.em.fork()
      const vault = await em.findOneOrFail(Entities.AgentVault, { address: { hex } })
      return { destroyed: vault.destroyed, info: await em.count(Entities.AgentVaultInfo, { agentVault: vault }) }
    }

    it("should mark vaults destroyed before the fix and drop their live info", async () => {
      const destroyed = await destroyLikeBeforeTheFix()
      const live = await liveVault()
      await execute(sql(DESTROYED_VAULTS))
      await execute(sql("002-verify"))
      expect(await state(destroyed)).to.deep.equal({ destroyed: true, info: 0 })
      expect(await state(live), 'a vault with no AgentDestroyed is left alone')
        .to.deep.equal({ destroyed: false, info: 1 })
    })

    // the watchdog already sets destroyed once the vault's info call reverts,
    // but leaves the stale AgentVaultInfo row
    it("should drop the live info of a vault the watchdog already marked destroyed", async () => {
      const destroyed = await destroyLikeBeforeTheFix()
      await execute(`UPDATE agent_vault SET destroyed = true`)
      await execute(sql(DESTROYED_VAULTS))
      expect(await state(destroyed)).to.deep.equal({ destroyed: true, info: 0 })
    })

    it("should be a no-op when run again", async () => {
      const destroyed = await destroyLikeBeforeTheFix()
      await execute(sql(DESTROYED_VAULTS))
      await execute(sql(DESTROYED_VAULTS))
      expect(await state(destroyed)).to.deep.equal({ destroyed: true, info: 0 })
    })

    it("should fail verification while a destroyed vault still looks live", async () => {
      await destroyLikeBeforeTheFix()
      await expect(execute(sql("002-verify"))).to.be.rejectedWith(/AgentDestroyed/)
    })
  })

  describe("failed xrp payment values", () => {

    async function storeTransactions(rows: { hash: string, value: bigint, result?: string }[]): Promise<void> {
      const em = context.orm.em.fork()
      const block = em.create(Entities.UnderlyingBlock, { height: 100, hash: 'B'.repeat(64), timestamp: 1700000000 })
      for (const row of rows) {
        em.create(Entities.UnderlyingTransaction, { block, ...row })
      }
      await em.flush()
    }

    async function value(hash: string): Promise<bigint> {
      return (await context.orm.em.fork().findOneOrFail(Entities.UnderlyingTransaction, { hash })).value
    }

    it("should zero the value of failed payments only", async () => {
      await storeTransactions([
        { hash: '1'.repeat(64), value: 5000000n, result: 'tesSUCCESS' },
        { hash: '2'.repeat(64), value: 25000000n, result: 'tecUNFUNDED_PAYMENT' },
        { hash: '3'.repeat(64), value: 7n, result: 'tecNO_DST_INSUF_XRP' },
        // utxo chains store no result
        { hash: '4'.repeat(64), value: 9n }
      ])
      await execute(sql(FAILED_XRP_PAYMENTS))
      await execute(sql("003-verify"))
      expect(await value('1'.repeat(64))).to.equal(5000000n)
      expect(await value('2'.repeat(64))).to.equal(0n)
      expect(await value('3'.repeat(64))).to.equal(0n)
      expect(await value('4'.repeat(64))).to.equal(9n)
    })

    it("should fail verification while a failed payment carries a value", async () => {
      await storeTransactions([{ hash: '2'.repeat(64), value: 25000000n, result: 'tecUNFUNDED_PAYMENT' }])
      await expect(execute(sql("003-verify"))).to.be.rejectedWith(/tesSUCCESS/)
    })
  })

  describe("pre-deploy job", () => {
    const run = promisify(execFile)

    function env(): NodeJS.ProcessEnv {
      const db = new TestConfigLoader().dbConfig as { dbName: string, host: string, port: number, user: string, password: string }
      return {
        ...process.env, DB_TYPE: 'postgres', DB_NAME: db.dbName, DB_HOST: db.host,
        DB_PORT: String(db.port), DB_USER: db.user, DB_PASSWORD: db.password,
        DB_SCHEMA_UPDATE_TYPE: 'safe', RUN_DATA_MIGRATIONS: ''
      }
    }

    function job() {
      return run(process.execPath, ['--import', 'tsx', JOB], { cwd: resolve(__dirname, '..'), env: env() })
    }

    it("should apply every pending migration and exit cleanly, without RUN_DATA_MIGRATIONS", async () => {
      const pending = (await pendingDataMigrations(context.orm)).map(m => m.name)
      expect(pending).to.include.members([DESTROYED_VAULTS, FAILED_XRP_PAYMENTS])
      await job()
      expect(await pendingDataMigrations(context.orm)).to.be.empty
    })

    // compose starts the services only once the job exits 0
    it("should exit non-zero and leave the migration pending when a backfill fails", async () => {
      const em = context.orm.em.fork()
      const block = em.create(Entities.UnderlyingBlock, { height: 100, hash: 'B'.repeat(64), timestamp: 1700000000 })
      em.create(Entities.UnderlyingTransaction, { block, hash: '2'.repeat(64), value: 1n, result: 'tecUNFUNDED_PAYMENT' })
      await em.flush()
      await execute(`
        CREATE FUNCTION backfill_test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'backfill refused'; END $$;
        CREATE TRIGGER backfill_test_refuse BEFORE UPDATE ON underlying_transaction
          FOR EACH ROW EXECUTE FUNCTION backfill_test_refuse();`)
      try {
        await expect(job()).to.be.rejected.and.eventually.have.property('code', 1)
      } finally {
        await execute(`
          DROP TRIGGER backfill_test_refuse ON underlying_transaction;
          DROP FUNCTION backfill_test_refuse();`)
      }
      expect((await pendingDataMigrations(context.orm)).map(m => m.name)).to.include(FAILED_XRP_PAYMENTS)
    })
  })
})
