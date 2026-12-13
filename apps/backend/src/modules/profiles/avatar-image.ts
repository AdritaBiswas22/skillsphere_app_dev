import sharp from 'sharp';

/** Uploaded pictures may be at most this big. */
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Profile pictures are stored as a square of this many pixels. */
const SIZE = 512;
/** Stops small files that unpack to enormous pictures. */
const MAX_PIXELS = 50_000_000;

// Only these decoders may read uploads. The file's content decides, not its name or type.
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: [
    'VipsForeignLoadJpegBuffer',
    'VipsForeignLoadPngBuffer',
    'VipsForeignLoadWebpBuffer',
  ],
});

/**
 * Turns an uploaded JPEG, PNG or WebP into a new square JPEG. Only the pixels
 * are kept, so hidden data such as the place a photo was taken is removed.
 * Throws if the file isn't a complete, readable picture.
 */
export function toAvatarJpeg(upload: Buffer): Promise<Buffer> {
  return sharp(upload, { limitInputPixels: MAX_PIXELS })
    .autoOrient()
    .resize(SIZE, SIZE, { fit: 'cover' })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 85 })
    .timeout({ seconds: 10 })
    .toBuffer();
}
