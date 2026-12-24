import { format, createLogger, type Logger } from "winston"
import { Console } from "winston/lib/winston/transports"
import DailyRotateFile from "winston-daily-rotate-file"


const logger_name = (require.main?.filename ?? "").split('/').pop()?.split('.').shift()

// winston's Logger type also declares the cli and syslog levels, but a logger created with the
// default npm levels has no such methods: logger.alert(...) compiles and then throws a TypeError.
// Hiding them makes a call to a missing level a compile error.
type MissingLevel = 'help' | 'data' | 'prompt' | 'input' | 'emerg' | 'alert' | 'crit' | 'warning' | 'notice'

export const logger: Omit<Logger, MissingLevel> = createLogger({
  transports: [
    new DailyRotateFile({
      filename: `./log/${logger_name}@%DATE%.log`,
      datePattern: "YYYY-MM-DD",
      zippedArchive: true,
      maxSize: "50m",
      maxFiles: "14d",
      level: "info",
      json: true,
      format: format.combine(
        format.timestamp(),
        format.errors({ stack: true }),
        format.json()
      ),
    }),
    new Console({
      level: "info",
      format: format.combine(
        format.colorize(),
        format.simple()
      )
    })
  ]
})