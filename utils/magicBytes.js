function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const pngSignature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47,
    0x0d, 0x0a, 0x1a, 0x0a
  ]);

  if (buffer.subarray(0, 8).equals(pngSignature)) {
    return 'png';
  }

  // WebP: RIFF....WEBP
  const riffTag = buffer.subarray(0, 4).toString('ascii');
  const webpTag = buffer.subarray(8, 12).toString('ascii');

  if (riffTag === 'RIFF' && webpTag === 'WEBP') {
    return 'webp';
  }

  return null;
}

module.exports = { detectImageFormat };
