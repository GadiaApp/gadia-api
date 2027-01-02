/**
 * One part of a JPEG image, with its length
 */
const part = (mark: number, content: Buffer) => {
  const length = Buffer.alloc(2)
  length.writeUInt16BE(content.length + 2)
  return Buffer.concat([Buffer.from([0xff, mark]), length, content])
}

const START = Buffer.from([0xff, 0xd8])
const END = Buffer.from([0xff, 0xd9])

/**
 * The shortest image that says its size. "said" is hidden in it, like the place where a phone took
 * the photo, and "after" follows its end.
 */
export function makePhoto({ width = 350, height = 450, said = '', after = '' } = {}): Buffer {
  const frame = Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0])
  return Buffer.concat([
    START,
    part(0xe0, Buffer.from('JFIF\0')),
    ...(said ? [part(0xe1, Buffer.from(`Exif\0\0${said}`)), part(0xfe, Buffer.from(said))] : []),
    part(0xc0, frame),
    part(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]),
    END,
    Buffer.from(after),
  ])
}
