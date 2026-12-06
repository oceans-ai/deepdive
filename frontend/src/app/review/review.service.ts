import { putSigned, putUpload } from '../services/signed-put';
import { platformApiUrl } from '../services/sign-in-config';
import { Injectable } from '@angular/core';
import { v4 as uuidv4 } from 'uuid';
import { BackendService } from '../services/backend.service';
import { PlatformApi } from '../services/platform-api';
import { Geometry } from './geometry';
import { ReviewFilter } from './filters';
import { environment } from '../../environments/environment';
import { HttpClient } from '@angular/common/http';

export type ReviewStatus = 'unreviewed' | 'reviewed' | 'checked';

/**
 * What the review workspace saves. Findings are edited as their own records, through the platform API
 * (services/findings-api.ts, functions/src/api/findings.ts; functions/src/findings.ts writes them
 * into the image's annotation for the classic canvas, AI and reports); review status and scale go on the image's
 * evidence record; snapshots and video frames are uploaded like any image, with what they were taken from.
 *
 * Data sets: what was captured or delivered together (one upload, one flight, one delivery from a device), named
 * and described, replacing hand-made folders. They are stored where folders were (projects/{id}/folders/{dataSetId},
 * images and videos keep folderPath), so existing folders are data sets and the classic screens still work.
 */
@Injectable({ providedIn: 'root' })
export class ReviewService {
  private api: PlatformApi;

  constructor( private backend: BackendService, private http: HttpClient) {
    this.api = new PlatformApi(http);
  }

  get uid(): string { return this.backend.getCurrentUser()?.uid; }

  get userName(): string {
    const u: any = this.backend.currentUserData || {};
    return u.displayName || [u.firstName || u.fistName, u.lastName].filter(Boolean).join(' ') || u.email || '';
  }

  /** A new finding on an image; on a thermal image (temps given) it is a thermal finding with its temperatures.
   *  The server measures it with the image's scale. */
  addFinding(evidence: any, geometry: Geometry, defectClass: string, severity: number, temps?: any, method?: string | null): Promise<string> {
    return this.api.findings.add({ evidenceId: evidence.id, geometry, defectClass, severity: severity || 0, thermal: temps || null, method: method || null });
  }

  /** Change a finding (shape, class, severity, note, review, AI decision, assignment, temperatures). The server
   *  counts the revision, measures a changed shape and notes who changed it. */
  updateFinding(f: any, changes: any): Promise<void> {
    return this.api.findings.update(f.id, changes);
  }

  setFindingReview(f: any, status: ReviewStatus): Promise<void> {
    return this.api.findings.update(f.id, { reviewStatus: status });
  }

  /** Delete a finding (the server notes who did it first; the history records it). */
  deleteFinding(f: any): Promise<void> {
    return this.api.findings.remove(f.id);
  }

  /** An AI detection people say is wrong: kept for training (ai_feedback), removed from the inspection. */
  rejectDetection(f: any, why: { reason?: string | null, note?: string | null } = {}): Promise<void> {
    return this.api.findings.reject(f.id, why);
  }

  setImageReview(evidence: any, status: ReviewStatus): Promise<void> {
    return this.api.evidence.update(evidence.id, { reviewStatus: status });
  }

  /** The image's scale from a known length (null: back to the plan's or the camera's); its findings are measured again. */
  setScale(evidence: any, mmPerPx: number | null): Promise<void> {
    return this.api.evidence.update(evidence.id, { scale: mmPerPx || null });
  }

  /** Load an image so its pixels can be read (storage must allow this origin). Fetched afresh into a blob: a copy the
   *  browser cached from a plain <img> (the tag history's thumbnails) has no CORS headers, and couldn't be read. */
  private loadImage(url: string): Promise<HTMLImageElement> {
    const fail = () => new Error('The image could not be read for a snapshot.');
    return fetch(url, { mode: 'cors', cache: 'no-store' }).then(r => (r.ok ? r.blob() : Promise.reject(fail()))).catch(() => Promise.reject(fail()))
      .then(blob => new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image(), local = URL.createObjectURL(blob);
        img.onload = () => { URL.revokeObjectURL(local); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(local); reject(fail()); };
        img.src = local;
      }));
  }

  async uploadBlob(blob: Blob, meta: Record<string, string>): Promise<void> {
    // off Firebase: a signed link from the API (functions/src/api/signed-uploads.ts)
    const fields: any = {};
    if (meta.parentImgId) { fields.parentImgId = meta.parentImgId; }
    if (meta.tagIds) { fields.tagIds = JSON.parse(meta.tagIds); }
    if (meta.snapshotArea) { fields.snapshotArea = JSON.parse(meta.snapshotArea); }
    if (meta.videoId) { fields.videoId = meta.videoId; }
    if (meta.frame) { fields.frame = Number(meta.frame); }
    if (meta.logFrame) { try { fields.logFrame = JSON.parse(meta.logFrame); } catch { /* not kept */ } }
    const start = await this.backend.uploads.start(meta.projectId, meta.folderPath,
      [{ name: meta.fileName, type: 'image/jpeg', size: blob.size, fields }]);
    const f = start.files[0];
    if (f.state === 'made') { await putSigned(f.uploadUrl, blob, 'image/jpeg'); await this.backend.uploads.stored(meta.projectId, [f.id]); }
  }

  /**
   * Keep part of an image as a snapshot: cut from the full-resolution original (bounds are in medium-copy pixels),
   * uploaded as an image of the same folder, linked to the image it was taken from and starting at these tags.
   */
  async snapshot(image: any, mediumWidth: number, bounds: { x: number, y: number, w: number, h: number }, tagIds: string[], assetId: string): Promise<string> {
    const original = await this.loadImage(image.fileUrl);
    const k = original.naturalWidth / (mediumWidth || original.naturalWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bounds.w * k)); canvas.height = Math.max(1, Math.round(bounds.h * k));
    canvas.getContext('2d').drawImage(original, bounds.x * k, bounds.y * k, bounds.w * k, bounds.h * k, 0, 0, canvas.width, canvas.height);
    const blob: Blob = await new Promise(resolve => canvas.toBlob(b => resolve(b), 'image/jpeg', 0.92));
    const name = `${String(image.fileName || 'image').replace(/\.[^.]+$/, '')} snapshot ${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.jpg`;
    await this.uploadBlob(blob, { projectId: image.projectId, folderPath: image.folderPath || '', assetId: assetId || '', fileName: name,
                              parentImgId: image.id, tagIds: JSON.stringify(tagIds || []),
                              snapshotArea: JSON.stringify({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }) });   // in the original's medium copy
    return name;
  }

  /** Keep the video's current frame as an image (as the classic player does), linked to the video and its time. */
  async captureFrame(video: HTMLVideoElement, record: any, assetId: string): Promise<string> {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const blob: Blob = await new Promise(resolve => canvas.toBlob(b => resolve(b), 'image/jpeg', 0.92));
    const t = Math.round(video.currentTime * 100) / 100;
    const name = `${String(record.fileName || 'video').replace(/\.[^.]+$/, '')} ${Math.floor(t / 60)}m${String(Math.floor(t % 60)).padStart(2, '0')}s.jpg`;
    await this.uploadBlob(blob, { projectId: record.projectId, folderPath: record.folderPath || '', assetId: assetId || '', fileName: name,
                              videoId: record.id, frame: String(t) });
    return name;
  }

  // ---------- data sets ----------

  /** A new data set of an inspection; returns its path (what images and videos store as folderPath). */
  addDataSet(projectId: string, name: string, extra: { dataType?: string | null, note?: string } = {}): Promise<string> {
    return this.api.dataSets.add({ projectId, name, ...extra });
  }

  /** Name, note, type, conditions, or equipment (register ids). */
  updateDataSet(path: string, changes: { name?: string, note?: string, dataType?: string, dataSource?: string | null, conditions?: any, equipment?: string[], closeUps?: boolean }): Promise<void> {
    return this.api.dataSets.update(path, changes);
  }

  /** A data set's own record, once (through the platform API when it runs as a server). */
  dataSetOnce(path: string): Promise<any> {
    return this.api.dataSets.get(path).catch(() => null);
  }

  /** A data set's images (not removed), once: their placement on the plant layout and size. */
  dataSetImagesOnce(projectId: string, path: string): Promise<any[]> {
    return this.api.dataSets.images(path);
  }

  /** The ids of the inspection's images (not removed) whose temperatures haven't been read. */
  imagesWithoutTemperatures(projectId: string): Promise<Set<string>> {
    return this.api.dataSets.inspectionImages(projectId).then(l => new Set(l.filter(i => !i.temperatures).map(i => i.id)));
  }

  /** A thermal data set and the visual one uploaded with it: a capture's images are each other's twins
   *  (images carry their capture: functions/src/cameras.ts). */
  pairDataSets(thermal: string, visual: string): Promise<void> {
    return this.api.dataSets.pair(thermal, visual);
  }

  /** The inspection methods an inspection's data covers (an inspection can hold thermal and visual data sets). */
  addMethods(projectId: string, methods: string[]): Promise<void> {
    return this.api.dataSets.addMethods(projectId, methods);
  }

  /** Remove a data set and its items (kept as deleted, as the classic screens do); the server finds its items. */
  deleteDataSet(path: string): Promise<void> {
    return this.api.dataSets.remove(path);
  }

  /** Move items (their image or video records) to another data set. */
  moveItems(items: any[], folderPath: string): Promise<void> {
    return items.length ? this.api.dataSets.moveItems(items.map(e => e.id), folderPath) : Promise.resolve();
  }

  deleteItems(items: any[]): Promise<void> {
    return items.length ? this.api.dataSets.deleteItems(items.map(e => e.id)) : Promise.resolve();
  }

  setItemsReview(items: any[], status: ReviewStatus): Promise<void> {
    return items.length ? this.api.evidence.reviewMany(items.map(e => e.id), status) : Promise.resolve();
  }

  tagItems(items: any[], tagId: string): Promise<void> {
    return items.length ? this.api.evidence.tagMany(items.map(e => e.id), tagId) : Promise.resolve();
  }


  /** Which of these fingerprints are in the inspection already, and in other inspections of the asset. */
  checkUploads(projectId: string, fingerprints: string[]): Promise<{ here: { fingerprint: string, dataSet: string }[], elsewhere: { fingerprint: string, inspection: string }[] }> {
    return this.backend.uploads.check(projectId, fingerprints);
  }

  /** Images of the inspection uploaded more than once: groups with the copy to keep and the extras. */
  findDuplicates(projectId: string): Promise<{ groups: { keep: any, extras: any[] }[], extras: number }> {
    return this.backend.uploads.duplicates(projectId);
  }

  /** Upload files into a data set. names: each file's fingerprint (and a copy's own name): the file is stored as
   *  {projectId}_{name}, so sending it again (a retry, another tab) adds nothing (functions/src/uploads.ts). */
  async upload(files: File[], folderPath: string, projectId: string, assetId: string,
               progress: (done: number, failed: number) => void,
               names?: Map<File, { fingerprint: string, name: string }>): Promise<{ done: number, failed: number, failedFiles: File[] }> {
    const signed = await this.uploadSigned(files, folderPath, projectId, progress, names);
    if (signed) { return signed; }
    throw new Error('Uploads go through the platform API\'s signed links');
  }

  /**
   * Off Firebase: files sent straight to the file store with links the API signs (functions/src/api/signed-uploads.ts),
   * then marked stored (the job prepares them). null while files are on Firebase (the SDK upload below is used).
   */
  private async uploadSigned(files: File[], folderPath: string, projectId: string, progress: (done: number, failed: number) => void,
                             names?: Map<File, { fingerprint: string, name: string }>): Promise<{ done: number, failed: number, failedFiles: File[] } | null> {
    const failedFiles: File[] = [];
    let done = 0;
    const todo: { file: File, id: string, target: { uploadUrl?: string, multipart?: any }, kind: 'images' | 'videos' }[] = [];
    for (let i = 0; i < files.length; i += 500) {
      const part = files.slice(i, i + 500);
      const start = await this.backend.uploads.start(projectId, folderPath, part.map(f => ({
        name: f.name, type: f.type || 'application/octet-stream', size: f.size, ...(names?.get(f) ? { fingerprint: names.get(f).fingerprint } : {}),
        // a copy asked for ("Upload all anyway": named fingerprint-<random>): a record of its own
        ...(names?.get(f) && names.get(f).name !== names.get(f).fingerprint ? { copy: true } : {}),
        ...((f.type || '').startsWith('video/') ? { kind: 'video' } : {}) })));
      if (!start.signed) { return null; }
      start.files.forEach((r, k) => {
        if (r.state === 'made') { todo.push({ file: part[k], id: r.id, target: { uploadUrl: r.uploadUrl, multipart: r.multipart }, kind: (part[k].type || '').startsWith('video/') ? 'videos' : 'images' }); } else { done++; }   // in the inspection already
      });
    }
    progress(done, 0);
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        const t = todo[next++];
        let ok = false;
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          // a big file goes in parts: a try again sends only the parts that didn't arrive
          try { await putUpload(this.backend.uploads, t.target, t.file, t.file.type || 'application/octet-stream'); ok = true; } catch { /* try again */ }
        }
        if (ok) { ok = await this.backend.uploads.stored(projectId, [t.id], t.kind).then(r => r.files[t.id] === 'stored', () => false); }
        if (ok) { done++; } else { failedFiles.push(t.file); }
        progress(done, failedFiles.length);
      }
    };
    await Promise.all(Array.from({ length: 4 }, () => worker()));
    return { done, failed: failedFiles.length, failedFiles };
  }

  /** Send one file; cancelled (and rejected) when no bytes move for 30 seconds. */

  /**
   * Read the temperatures of some thermal images again (the thermal service, with these capture conditions);
   * their scans follow. Returns how many were read and why others weren't.
   */
  /** Scan a data set's thermal images (functions/src/pvscan.ts). */
  /** After an upload: temperatures, placing on the plant layout, scanning (functions/src/pipeline.ts). */
  processDataSet(projectId: string, dataSetPath: string, expected = 0): Promise<any> {
    return this.backend.plant.process(projectId, dataSetPath, expected);
  }

  placeDataSet(projectId: string, dataSetPath: string): Promise<{ layoutId: string, version: number, summary: any }> {
    return this.backend.placeDataSet(projectId, dataSetPath);
  }

  scanDataSet(projectId: string, dataSetPath: string): Promise<{ method: string, images: number, found: number, summary?: any }> {
    return this.backend.plant.scan(projectId, dataSetPath);
  }

  /** Judge a scanned data set again under a rule set ('profile' or 'library:<key>'): preview (apply false) or file the findings. */
  rejudgeDataSet(projectId: string, dataSetPath: string, use: string, apply: boolean): Promise<{ ruleSet: any, found: number, counts: Record<string, number> }> {
    return this.backend.plant.rejudge(projectId, dataSetPath, use, apply);
  }

  /** A data set's temperatures read again on the server, queued (the work queue): { taskId, queued }. onlyMissing:
   *  just its images without them. */
  readDataSetTemperatures(projectId: string, dataSetPath: string, conditions: any, onlyMissing = false): Promise<{ taskId: string, queued: boolean }> {
    return this.backend.plant.dataSetTemperatures(projectId, dataSetPath, conditions, onlyMissing);
  }

  // ---------- saved views ----------

  /** A named filter, for this inspection or (projectId null) every inspection of the organisation. */
  /** Its id. */
  saveView(domain: string, projectId: string | null, name: string, filter: ReviewFilter): Promise<string> {
    return this.api.views.add({ domain, projectId, name, filter: JSON.parse(JSON.stringify(filter)) });
  }

  deleteView(id: string): Promise<void> { return this.api.views.remove(id); }

  // ---------- AI ----------

  /**
   * Run the AI on some of an inspection's images (null: all), with its AI classes' latest models, as the classic
   * screen does; the engine skips the images not chosen. Detections arrive as findings to confirm.
   */
  /** Run the AI classes on these images (null: all of the inspection's); how many runs started. Through the platform
   *  API, which holds the engine's key and picks each class's latest model. */


}
