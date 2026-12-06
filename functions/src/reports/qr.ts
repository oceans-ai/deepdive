import * as QRCode from 'qrcode';

/** A QR code of the text, as an SVG data: URI (black squares on white, a quiet zone of 2). */
export function qrDataUri(text: string): string {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size, q = 2, size = n + q * 2;
  let path = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) { if (qr.modules.get(x, y)) { path += `M${x + q} ${y + q}h1v1h-1z`; } }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">`
    + `<rect width="${size}" height="${size}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
