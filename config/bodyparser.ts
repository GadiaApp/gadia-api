import { defineConfig } from '@adonisjs/core/bodyparser'

/**
 * A file is only read by the route that wants one, once the right to send it is
 * checked. Nobody else can fill the disk.
 */
const bodyParserConfig = defineConfig({
  allowedMethods: ['POST', 'PUT', 'PATCH', 'DELETE'],

  form: {
    convertEmptyStringsToNull: true,
    types: ['application/x-www-form-urlencoded'],
  },

  json: {
    convertEmptyStringsToNull: true,
    types: [
      'application/json',
      'application/json-patch+json',
      'application/vnd.api+json',
      'application/csp-report',
    ],
  },

  multipart: {
    autoProcess: false,
    convertEmptyStringsToNull: true,
    processManually: [],

    limit: '20mb',
    types: ['multipart/form-data'],
  },
})

export default bodyParserConfig
