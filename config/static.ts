import { basename } from 'node:path'
import { defineConfig } from '@adonisjs/static'

/**
 * Angular adds a hash of the content to these names: main-ABCD1234.js
 */
const HASHED_NAME = /-[\dA-Z]{8}\.\w+$/

/**
 * Serves the compiled frontend, expected in the "public" folder. It is
 * copied there when the image is built.
 */
export default defineConfig({
  enabled: true,
  etag: true,
  lastModified: true,
  dotFiles: 'ignore',
  acceptRanges: false,
  cacheControl: false,
  headers: (path) => ({
    'Cache-Control': HASHED_NAME.test(basename(path))
      ? 'public, max-age=31536000, immutable'
      : 'no-cache',
  }),
})
