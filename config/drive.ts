import env from '#start/env'
import app from '@adonisjs/core/services/app'
import { defineConfig, services } from '@adonisjs/drive'

/**
 * Bucket permissions decide who can read: many S3 services do not support
 * permissions on each file (ACL).
 */
export function s3Options() {
  return {
    credentials: {
      accessKeyId: env.get('S3_ACCESS_KEY_ID')!,
      secretAccessKey: env.get('S3_SECRET_ACCESS_KEY')!,
    },
    region: env.get('S3_REGION')!,
    bucket: env.get('S3_BUCKET')!,
    endpoint: env.get('S3_ENDPOINT'),
    forcePathStyle: env.get('S3_FORCE_PATH_STYLE', false),
    supportsACL: false,
    visibility: 'private' as const,
  }
}

/**
 * Files are never served directly: they go through the API, which checks
 * who asks for them.
 */
const driveConfig = defineConfig({
  default: env.get('STORAGE_DISK'),

  services: {
    local: services.fs({
      location: app.makePath(env.get('STORAGE_PATH') ?? 'storage'),
      visibility: 'private',
    }),
    s3: services.s3(s3Options()),
  },
})

export default driveConfig

declare module '@adonisjs/drive/types' {
  export interface DriveDisks extends InferDriveDisks<typeof driveConfig> {}
}
