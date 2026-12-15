const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs/promises');

const { detectImageFormat } = require('./utils/magicBytes');
const { processImage } = require('./services/mediaService');

const app = express();
const PORT = process.env.PORT || 3000;
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MANIFEST_PATH = path.join(UPLOADS_DIR, 'manifest.json');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1
  }
});

app.use(express.json());
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOADS_DIR));

async function readManifest() {
  try {
    const content = await fs.readFile(MANIFEST_PATH, 'utf8');
    const data = JSON.parse(content);
    return Array.isArray(data) ? data : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function writeManifest(images) {
  await fs.writeFile(MANIFEST_PATH, JSON.stringify(images, null, 2), 'utf8');
}

app.post('/api/images', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Выберите изображение для загрузки' });
    }

    const format = detectImageFormat(req.file.buffer);
    if (!format) {
      return res.status(400).json({
        error: 'Файл не является допустимым изображением (JPEG, PNG или WebP)'
      });
    }

    const image = await processImage(req.file.buffer, {
      watermarkText: req.body.watermark,
      quality: req.body.quality
    });

    const images = await readManifest();
    const savedImage = {
      ...image,
      createdAt: new Date().toISOString()
    };

    images.unshift(savedImage);
    await writeManifest(images);

    return res.status(201).json(savedImage);
  } catch (error) {
    next(error);
  }
});

app.get('/api/images', async (req, res, next) => {
  try {
    const images = await readManifest();
    images.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(images);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/images/:id', async (req, res, next) => {
  try {
    const images = await readManifest();
    const imageIndex = images.findIndex((image) => image.id === req.params.id);

    if (imageIndex === -1) {
      return res.status(404).json({ error: 'Изображение не найдено' });
    }

    const [image] = images.splice(imageIndex, 1);

    await Promise.all([
      fs.unlink(path.join(UPLOADS_DIR, `${image.id}-thumb.webp`)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      }),
      fs.unlink(path.join(UPLOADS_DIR, `${image.id}-full.webp`)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      })
    ]);

    await writeManifest(images);
    res.json({ message: 'Изображение удалено' });
  } catch (error) {
    next(error);
  }
});

// Общий обработчик ошибок Express (четыре аргумента обязательны).
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Файл превышает лимит 5 МБ' });
    }
    return res.status(400).json({ error: 'Ошибка загрузки: ' + err.code });
  }

  if (err.status === 400) {
    return res.status(400).json({ error: err.message });
  }

  console.error(err);
  return res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

async function startServer() {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });

  // Создаём реестр при первом запуске.
  try {
    await fs.access(MANIFEST_PATH);
  } catch {
    await writeManifest([]);
  }

  app.listen(PORT, () => {
    console.log(`Сервер запущен: http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('Не удалось запустить сервер:', error);
  process.exit(1);
});
