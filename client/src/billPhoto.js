// Shrinks a bill photo in the browser before upload. Phone photos are often
// 3–8 MB; a 1600-pixel JPEG is plenty to read a bill and is usually under 500 KB.
const MAX_SIDE = 1600;

export async function photoToDataUrl(file) {
  let bitmap;
  try {
    // Decodes the image and applies the phone's rotation (EXIF) for us.
    bitmap = await createImageBitmap(file);
  } catch {
    // e.g. iPhone HEIC photos, which most browsers can't open.
    throw new Error("This browser can't open that image. Try a JPEG or PNG photo.");
  }

  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  return canvas.toDataURL('image/jpeg', 0.85);
}
