const sharp = require('sharp');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs/promises');
const { detectImageFormat } = require('../utils/magicBytes');

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

function escapeXml(value) {
  return String(value).replace(/[&<>'"]/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&apos;',
    '"': '&quot;'
  }[ch]));
}

function createWatermarkSvg(text, width, height) {
  // SVG всегда помещается внутрь итогового изображения.
  const svgWidth = Math.max(1, Math.min(width, 400));
  const svgHeight = Math.max(1, Math.min(height, 48));
  const fontSize = Math.max(1, Math.min(18, Math.floor(svgHeight * 0.42)));
  const safeText = escapeXml(String(text).slice(0, 30));

  const svg = `
    <svg width="${svgWidth}" height="${svgHeight}"
         viewBox="0 0 ${svgWidth} ${svgHeight}"
         xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${svgWidth}" height="${svgHeight}"
            rx="4" fill="rgba(0,0,0,0.45)" />
      <text x="50%" y="52%" dominant-baseline="middle"
            text-anchor="middle" font-family="Arial, sans-serif"
            font-size="${fontSize}" fill="rgba(255,255,255,0.95)">
        ${safeText}
      </text>
    </svg>
  `;

  return Buffer.from(svg);
}

async function processImage(buffer, options = {}) {
  const format = detectImageFormat(buffer);

  if (!format) {
    const error = new Error('Файл не является допустимым изображением');
    error.status = 400;
    throw error;
  }

  const rawQuality = options.quality === undefined || options.quality === ''
    ? 80
    : Number(options.quality);

  if (!Number.isInteger(rawQuality) || rawQuality < 30 || rawQuality > 95) {
    const error = new Error('Качество должно быть целым числом от 30 до 95');
    error.status = 400;
    throw error;
  }

  const id = crypto.randomUUID();
  const thumbPath = path.join(UPLOADS_DIR, `${id}-thumb.webp`);
  const fullPath = path.join(UPLOADS_DIR, `${id}-full.webp`);

  try {
    // rotate() применяет EXIF Orientation к пикселям.
    const originalMeta = await sharp(buffer).rotate().metadata();

    if (!originalMeta.width || !originalMeta.height) {
      const error = new Error('Не удалось определить размеры изображения');
      error.status = 400;
      throw error;
    }

    // Версия 1: квадратное превью 300x300.
    await sharp(buffer)
      .rotate()
      .resize(300, 300, { fit: 'cover' })
      .webp({ quality: 75 })
      .toFile(thumbPath);

    // Версия 2: основное изображение, ширина не более 1200 px.
    let fullPipeline = sharp(buffer)
      .rotate()
      .resize({
        width: 1200,
        withoutEnlargement: true
      });

    // metadata() читает исходные метаданные, поэтому размеры после rotate/resize
    // рассчитываем отдельно для корректного размера SVG-водяного знака.
    const swapsDimensions = [5, 6, 7, 8].includes(originalMeta.orientation);
    const orientedWidth = swapsDimensions ? originalMeta.height : originalMeta.width;
    const orientedHeight = swapsDimensions ? originalMeta.width : originalMeta.height;
    const scale = Math.min(1, 1200 / orientedWidth);
    const finalWidth = Math.max(1, Math.round(orientedWidth * scale));
    const finalHeight = Math.max(1, Math.round(orientedHeight * scale));

    const watermarkText = String(options.watermarkText || '').trim().slice(0, 30);

    if (watermarkText) {
      const watermarkSvg = createWatermarkSvg(
        watermarkText,
        finalWidth,
        finalHeight
      );

      fullPipeline = fullPipeline.composite([{
        input: watermarkSvg,
        gravity: 'southeast'
      }]);
    }

    await fullPipeline
      .webp({ quality: rawQuality })
      .toFile(fullPath);

    const fullStats = await fs.stat(fullPath);
    const originalSize = buffer.length;
    const compressionPercent = originalSize === 0
      ? 0
      : Number(((1 - fullStats.size / originalSize) * 100).toFixed(2));

    return {
      id,
      originalFormat: format,
      originalSize,
      processedSize: fullStats.size,
      compressionPercent,
      width: finalWidth,
      height: finalHeight,
      thumbUrl: `/uploads/${id}-thumb.webp`,
      fullUrl: `/uploads/${id}-full.webp`
    };
  } catch (error) {
    // Не оставляем превью, если обработка основной версии завершилась ошибкой.
    await Promise.all([
      fs.unlink(thumbPath).catch(() => {}),
      fs.unlink(fullPath).catch(() => {})
    ]);

    if (error.status) throw error;

    const invalidImageError = new Error('Изображение повреждено или имеет неподдерживаемый формат');
    invalidImageError.status = 400;
    throw invalidImageError;
  }
}

module.exports = { processImage };
