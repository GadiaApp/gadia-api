import env from '#start/env'

export default class InfoController {
  show() {
    return { name: 'gadia', version: env.get('APP_VERSION', 'dev') }
  }
}
