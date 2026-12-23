import env from '#start/env'
import app from '@adonisjs/core/services/app'
import { defineConfig, targets } from '@adonisjs/core/logger'
import { hideValues } from '#services/safe_error'

const loggerConfig = defineConfig({
  default: 'app',

  /**
   * The loggers object can be used to define multiple loggers.
   * By default, we configure only one logger (named "app").
   */
  loggers: {
    app: {
      enabled: true,
      name: env.get('APP_NAME'),
      level: env.get('LOG_LEVEL'),
      redact: ['authorization', 'cookie', '["set-cookie"]']
        .flatMap((name) => {
          const suffix = name.startsWith('[') ? name : `.${name}`
          return [name, `headers${suffix}`, `*.headers${suffix}`]
        })
        .concat('err.detail'),
      hooks: {
        /**
         * AdonisJS also uses the message of an error as the text of the line
         */
        logMethod(args, method) {
          const [first, ...rest] = args as unknown[]
          const isError = first instanceof Error
          const { error, clean } = hideValues(isError ? first : (first as any)?.err)
          if (error !== undefined) {
            const safe = isError ? error : { ...(first as object), err: error }
            const texts = rest.map((value) => (typeof value === 'string' ? clean(value) : value))
            return method.apply(this, [safe, ...texts] as Parameters<typeof method>)
          }
          return method.apply(this, args)
        },
      },
      transport: {
        targets: targets()
          .pushIf(!app.inProduction, targets.pretty())
          .pushIf(app.inProduction, targets.file({ destination: 1 }))
          .toArray(),
      },
    },
  },
})

export default loggerConfig

/**
 * Inferring types for the list of loggers you have configured
 * in your application.
 */
declare module '@adonisjs/core/types' {
  export interface LoggersList extends InferLoggers<typeof loggerConfig> {}
}
