import { inject } from '@adonisjs/core'
import BaseJob from '#services/base_job'
import NetworkReader from '#services/transit/network_reader'

interface Payload {
  networkId: string
}

@inject()
export default class ReadTimetableJob extends BaseJob<Payload> {
  constructor(private reader: NetworkReader) {
    super()
  }

  async handle() {
    await this.reader.read(this.payload.networkId)
  }
}
