/**
 * Stored files, by path, for the API, the jobs and the upload pipeline: an S3-compatible store (SeaweedFS locally,
 * MinIO or another on customers' servers, AWS S3, ...): S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY,
 * S3_REGION (default us-east-1); S3_PUBLIC_ENDPOINT, when browsers reach the store at another address than the API does.
 *
 * Records keep a file's path; the browser gets a link signed for a while when the API sends it the record (links.ts),
 * so who may see a file follows who may see its record.
 */
import { CompleteMultipartUploadCommand, CopyObjectCommand, CreateMultipartUploadCommand, DeleteObjectCommand,
  DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, ListPartsCommand, PutObjectCommand, S3Client,
  UploadPartCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

// ---------- S3
let s3Client: S3Client | null = null, s3Public: S3Client | null = null;
const s3Bucket = () => process.env.S3_BUCKET || 'deepdive';
function s3(forBrowser = false): S3Client {
  const make = (endpoint?: string) => new S3Client({
    endpoint, region: process.env.S3_REGION || 'us-east-1', forcePathStyle: true,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY || '', secretAccessKey: process.env.S3_SECRET_KEY || '' },
    // checksums only where an operation needs them: newer AWS SDKs add them to every request and signed link
    // (x-amz-checksum-mode), which S3-compatible stores (SeaweedFS, MinIO) refuse
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  if (forBrowser && process.env.S3_PUBLIC_ENDPOINT && process.env.S3_PUBLIC_ENDPOINT !== process.env.S3_ENDPOINT) {
    return s3Public = s3Public || make(process.env.S3_PUBLIC_ENDPOINT);
  }
  return s3Client = s3Client || make(process.env.S3_ENDPOINT);
}
const missing = (e: any) => e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404;

/** A stored file's contents. */
export async function readFile(path: string): Promise<Buffer> {
  const r = await s3().send(new GetObjectCommand({ Bucket: s3Bucket(), Key: path }));
  return Buffer.from(await (r.Body as any).transformToByteArray());
}

/** Store a file (JSON as application/json). */
export async function writeFile(path: string, data: string | Buffer, contentType = 'application/json'): Promise<void> {
  await s3().send(new PutObjectCommand({ Bucket: s3Bucket(), Key: path, Body: typeof data === 'string' ? Buffer.from(data) : data, ContentType: contentType }));
}

/** Remove a stored file (nothing when it isn't there). */
export async function removeFile(path: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: s3Bucket(), Key: path })).catch(() => null);
}

/** Remove every stored file under a folder (e.g. a model's tiles). */
export async function removeFolder(prefix: string): Promise<void> {
  let token: string | undefined;
  do {
    const page: any = await s3().send(new ListObjectsV2Command({ Bucket: s3Bucket(), Prefix: prefix, ContinuationToken: token })).catch(() => null);
    const keys = (page?.Contents || []).map((o: any) => ({ Key: o.Key }));
    if (keys.length) { await s3().send(new DeleteObjectsCommand({ Bucket: s3Bucket(), Delete: { Objects: keys, Quiet: true } })).catch(() => null); }
    token = page?.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
}

/** Copy a stored file. */
export async function copyFile(from: string, to: string): Promise<void> {
  await s3().send(new CopyObjectCommand({ Bucket: s3Bucket(), Key: to, CopySource: `${s3Bucket()}/${from.split('/').map(encodeURIComponent).join('/')}` }));
}

/** Whether a file is stored. */
export async function fileExists(path: string): Promise<boolean> {
  try { await s3().send(new HeadObjectCommand({ Bucket: s3Bucket(), Key: path })); return true; } catch (e: any) { if (missing(e)) { return false; } throw e; }}

/** A link a browser can read the file with, for `seconds` from `signedAt` (the same inputs give the same link). */
export async function readLink(path: string, seconds = 2 * 3600, signedAt = new Date()): Promise<string> {
  // a file that could run as a page (an SVG, HTML, XML or script kept before uploads were checked) is only ever a download
  const active = /\.(svg|svgz|html?|xhtml|xml|js|mjs)$/i.test(path);
  return getSignedUrl(s3(true), new GetObjectCommand({ Bucket: s3Bucket(), Key: path,
    ...(active ? { ResponseContentDisposition: 'attachment', ResponseContentType: 'application/octet-stream' } : {}) }), { expiresIn: seconds, signingDate: signedAt });
}

/**
 * Whether an upload's type is one deepdive takes as a picture or a video (the security review of 2026-11-30, A2): raster
 * images and videos only; never SVG, HTML, XML or scripts, which a browser could run on the app's address.
 */
export const SAFE_IMAGE = /^image\/(jpeg|jpg|pjpeg|png|gif|webp|tiff|bmp|heic|heif|avif|x-adobe-dng|x-dcraw|x-portable-[a-z]+|x-ms-bmp|vnd\.ms-photo)$/i;
export const SAFE_VIDEO = /^video\/(mp4|quicktime|webm|x-msvideo|x-matroska|mpeg|3gpp|3gpp2|x-ms-wmv|ogg|avi|mp2t|x-m4v)$/i;
export const safeMedia = (type: string) => SAFE_IMAGE.test(type) || SAFE_VIDEO.test(type);

/** A link a browser can store the file at (PUT, with this content type), for `seconds`; with `size`, only a file of
 *  exactly that many bytes (the length is signed, so the store refuses a bigger one than the API allowed). */
export async function writeLink(path: string, contentType: string, seconds = 3600, size?: number): Promise<string> {
  return getSignedUrl(s3(true), new PutObjectCommand({ Bucket: s3Bucket(), Key: path, ContentType: contentType, ...(size ? { ContentLength: size } : {}) }),
                      { expiresIn: seconds, ...(size ? { signableHeaders: new Set(['content-type', 'content-length']) } : {}) });
}

/** Links for the installation's own services (the detector, the trainer): signed for the store's address inside the
 *  installation (S3_ENDPOINT), which those services reach and browsers may not. An outside engine gets readLink's. */
export async function serviceReadLink(path: string, seconds = 6 * 3600): Promise<string> {
  return getSignedUrl(s3(false), new GetObjectCommand({ Bucket: s3Bucket(), Key: path }), { expiresIn: seconds });
}
export async function serviceWriteLink(path: string, contentType: string, seconds = 3600): Promise<string> {
  return getSignedUrl(s3(false), new PutObjectCommand({ Bucket: s3Bucket(), Key: path, ContentType: contentType }), { expiresIn: seconds });
}

// ---------- big files in parts (api/multipart.ts): the browser sends each part to a signed link, and can carry on

/** A file to be sent in parts: the store's id for this upload. */
export async function startMultipart(path: string, contentType: string): Promise<string> {
  const r = await s3().send(new CreateMultipartUploadCommand({ Bucket: s3Bucket(), Key: path, ContentType: contentType }));
  if (!r.UploadId) { throw new Error('The file store did not start the upload'); }
  return r.UploadId;
}

/** A link a browser can send part `n` (1, 2, ...) of the upload to (PUT), for `seconds`. */
export async function partLink(path: string, uploadId: string, n: number, seconds = 6 * 3600): Promise<string> {
  return getSignedUrl(s3(true), new UploadPartCommand({ Bucket: s3Bucket(), Key: path, UploadId: uploadId, PartNumber: n }), { expiresIn: seconds });
}

/** The parts the store has of the upload (null when the upload is gone: finished or given up). */
export async function partsOf(path: string, uploadId: string): Promise<{ n: number, size: number, etag: string }[] | null> {
  const out: { n: number, size: number, etag: string }[] = [];
  let marker: string | undefined;
  try {
    for (;;) {
      const r: any = await s3().send(new ListPartsCommand({ Bucket: s3Bucket(), Key: path, UploadId: uploadId, PartNumberMarker: marker }));
      (r.Parts || []).forEach((p: any) => out.push({ n: Number(p.PartNumber), size: Number(p.Size), etag: String(p.ETag || '') }));
      if (!r.IsTruncated || !r.NextPartNumberMarker) { break; }
      marker = String(r.NextPartNumberMarker);
    }
  } catch (e: any) {
    if (e?.name === 'NoSuchUpload' || e?.$metadata?.httpStatusCode === 404) { return null; }
    throw e;
  }
  return out.sort((a, b) => a.n - b.n);
}

/** The parts put together into the file. */
export async function completeMultipart(path: string, uploadId: string, parts: { n: number, etag: string }[]): Promise<void> {
  await s3().send(new CompleteMultipartUploadCommand({ Bucket: s3Bucket(), Key: path, UploadId: uploadId,
    MultipartUpload: { Parts: parts.map(p => ({ PartNumber: p.n, ETag: p.etag })) } }));
}

/** A file field's path (a path as records keep it); null for anything else (a link). */
export function pathOf(v: any): string | null {
  if (typeof v !== 'string' || !v || /^https?:\/\//.test(v)) { return null; }
  return v.startsWith('/') ? null : v;
}
