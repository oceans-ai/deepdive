import { Observable } from 'rxjs';
import { Injectable } from '@angular/core';
import { BehaviorSubject, of } from 'rxjs';
import { catchError, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { BackendService } from './backend.service';
import { Equipment } from '../models/equipment';

/** The organisation's equipment register (models/equipment.ts): read live, saved, and copied onto what used it. */
@Injectable({ providedIn: 'root' })
export class EquipmentService {
  /** The register of the organisation in use (staff see it all; a client, its own items). */
  readonly items$ = new BehaviorSubject<Equipment[]>([]);
  readonly loaded$ = new BehaviorSubject<boolean>(false);

  constructor(private backend: BackendService) {
    this.backend.orgSettings$.pipe(
      map(o => o?.id || null), distinctUntilChanged(),
      switchMap((id: string) => id ? this.backend.orgSet$(id, 'equipment').pipe(catchError(() => of([]))) as Observable<Equipment[]> : of([])),
    ).subscribe(all => {
      this.items$.next([...all].sort((a, b) => (a.kind || '').localeCompare(b.kind || '') || `${a.make} ${a.model}`.localeCompare(`${b.make} ${b.model}`)));
      this.loaded$.next(true);
    });
  }

  get orgId(): string { return this.backend.ORG_SETTINGS?.id || null; }
  private get uid(): string { return this.backend.getCurrentUser()?.uid; }

  /** Items in use (not retired). */
  get active(): Equipment[] { return this.items$.value.filter(e => !e.retired); }

  /** Add or change an item; resolves with its id. */
  async save(e: Equipment): Promise<string> {
    const { id, ...data } = JSON.parse(JSON.stringify(e));
    if (id) { await this.backend.platformApi.register.updateEquipment(id, data); return id; }
    return (await this.backend.platformApi.register.addEquipment(this.orgId, data)).id;
  }

  setRetired(id: string, retired: boolean): Promise<void> {
    return this.backend.platformApi.register.retire(id, retired);
  }

  /** Store a calibration certificate beside the item; resolves with its path. */
  async uploadCertificate(equipmentId: string, file: File): Promise<string> {
    const path = `equipment/${this.orgId}/${equipmentId}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, '_')}`;
    // through the platform API's upload link (functions/src/api/filelinks.ts)
    const r = await this.backend.storeFile('equipment-certificate', file, file.name, file.type || 'application/pdf',
                                           { orgId: this.orgId, equipmentId }, () => path);
    return r.path;
  }

  certificateUrl(path: string): Promise<string> { return this.backend.fileUrl(path); }
}
