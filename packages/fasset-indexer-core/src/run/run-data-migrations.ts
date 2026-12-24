import { ConfigLoader } from "../config/config"
import { createOrm } from "../orm/mikro-orm.config"
import { logger } from "../logger"


// The pre-deploy job: reconcile the schema, apply every outstanding data
// migration, and exit. A deployment runs it to completion before starting any
// service (the `migrate` service in compose.yaml), so the services never need
// RUN_DATA_MIGRATIONS, and still refuse to start if the job was skipped.
// The exit code is the gate: anything but 0 keeps the services from starting.
async function migrate(): Promise<void> {
  const config = new ConfigLoader()
  const orm = await createOrm(config.dbConfig, config.dbSchemaUpdateType, true)
  await orm.close()
}

migrate().then(
  () => {
    logger.info("data migrations are up to date")
    process.exit(0)
  },
  (e: unknown) => {
    logger.error(`data migrations failed: ${e instanceof Error ? e.stack : e}`)
    process.exit(1)
  }
)
