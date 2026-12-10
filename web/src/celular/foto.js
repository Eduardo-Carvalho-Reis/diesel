/** Reduz a foto da câmera (até 1600 px, JPEG 80%) para caber no aparelho e subir rápido no 4G. */
export async function comprimir(arquivo, maximo = 1600, qualidade = 0.8) {
  const bitmap = await carregar(arquivo);
  const escala = Math.min(1, maximo / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * escala); const h = Math.round(bitmap.height * escala);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  if (bitmap.close) bitmap.close();
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', qualidade));
  return blob || arquivo;
}

async function carregar(arquivo) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); } catch { /* cai para <img> */ }
  }
  const url = URL.createObjectURL(arquivo);
  try {
    const img = new Image();
    await new Promise((ok, falha) => { img.onload = ok; img.onerror = falha; img.src = url; });
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
