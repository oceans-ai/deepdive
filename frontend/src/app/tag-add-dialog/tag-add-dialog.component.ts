import { Component, Inject, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { BackendService } from '../services/backend.service';
import { UntypedFormControl, UntypedFormGroup, Validators } from '@angular/forms';
import { takeUntil } from 'rxjs/operators';
import { BehaviorSubject, Subject } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ToastrService } from 'ngx-toastr';
import { Clipboard } from '@angular/cdk/clipboard';
import { v4 as uuidv4 } from 'uuid';
import { CONDITIONS, inkOn } from '../models/condition';

import { classMethods, Method, METHODS } from '../models/methods';

@Component({
    selector: 'app-tag-add-dialog',
    templateUrl: './tag-add-dialog.component.html',
    styleUrls: ['./tag-add-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TagAddDialogComponent implements OnInit, OnDestroy {
  public tag = '';
  public description = '';
  public sensitivity = false;
  public levels: any = environment.severityLevels;
  public tags = [];
  public chart = '';
  /** The inspection methods the class applies to (models/methods.ts). */
  public methods: string[] = ['visual'];
  public allMethods = METHODS;
  /** The inspection's methods first (a new class applies to them); the others on asking, or when the class has one. */
  get ownMethods(): Method[] {
    const own: string[] = this.data?.inspectionMethods || [];
    return own.length ? METHODS.filter(m => own.includes(m.key)) : METHODS;
  }
  get otherMethods(): Method[] { return METHODS.filter(m => !this.ownMethods.includes(m)); }
  showOther = false;
  onDestroy$ = new Subject();
  form = new UntypedFormGroup({
    tag: new UntypedFormControl('', [Validators.required]),
    sensitivity: new UntypedFormControl(false, []),
  });
  constructor(@Inject(MAT_DIALOG_DATA) public data: any,
    public backendService: BackendService,
    public toastr: ToastrService,
    public dialogRef: MatDialogRef<TagAddDialogComponent>,
    private clipboard: Clipboard) {
  }

  tagsOverflow(): boolean {
    return this.tags.length === this.backendService.CONSTANTS.TAGS_MAX_COUNT;
  }

  isNameValid(): boolean {
    return !this.tag || !this.tags.find(tag => tag.tag.toLowerCase() === this.tag.toLowerCase());
  }

  /**
   * For an inspection made from a profile (data.fromProfile, data.policy, data.standardClasses): a new class (or one
   * not from the profile) is either proposed for the standard or kept to this inspection, saying why and which
   * standard class it falls under, so trends, defect tracking and AI still count it ('__none' when none fits).
   */
  scopeMode: 'propose' | 'local' = 'propose';
  localReason = '';
  rollsUpTo: string = null;
  get scopeApplies(): boolean { return !!this.data.fromProfile && !(this.data.edit && this.data.tag?.profileClassKey); }
  get mayKeepLocal(): boolean { return this.data.policy === 'open'; }
  scopeValid(): boolean {
    return !this.scopeApplies || this.scopeMode === 'propose' || (!!this.localReason.trim() && !!this.rollsUpTo);
  }
  private scope(): { local: boolean, localReason?: string, rollsUpTo?: string | null } | undefined {
    if (!this.scopeApplies) { return undefined; }
    return this.scopeMode === 'local' ? { local: true, localReason: this.localReason.trim(), rollsUpTo: this.rollsUpTo === '__none' ? null : this.rollsUpTo }
                                      : { local: false };
  }

  toggleMethod(key: string): void {
    const next = this.methods.includes(key) ? this.methods.filter(m => m !== key) : [...this.methods, key];
    if (next.length) { this.methods = next; }   // a class applies to at least one method
  }

  sensitiveLevel = 3;
  sensitivityChange(checked: boolean) {
    if (checked) {
      this.addTable(this.sensitiveLevel);
    } else {
      this.selectedLevels = [];
    }
  }

  ngOnDestroy() {
    this.onDestroy$.next();
    this.onDestroy$.complete();

  }
  ngOnInit(): void {
    this.dialogRef.updatePosition({ right: '0' });
    this.tags = this.data.tags;
    // a new class applies to the inspection's methods (a UT inspection's classes to UT, not visual)
    if (!this.data.edit && this.data?.inspectionMethods?.length) { this.methods = [...this.data.inspectionMethods]; }
    if (this.data.edit) {
      this.sensitivity = this.data.tag.sensitivity;
      // a copy, with each level's title (classes from a profile carry label)
      this.selectedLevels = (this.data.tag.levels || []).map(l => ({ ...l, title: l.title ?? l.label ?? '' }));
      this.sensitiveLevel = this.data.tag.levels.length;
      this.tag = this.data.tag.tag;
      this.description = this.data.tag.description || '';
      this.methods = classMethods(this.data.tag);
      this.showOther = this.methods.some(k => this.otherMethods.some(m => m.key === k));
      if (this.data.tag.local) {
        this.scopeMode = 'local'; this.localReason = this.data.tag.localReason || ''; this.rollsUpTo = this.data.tag.rollsUpTo || '__none';
      }
      this.levels.forEach((level, i) => {
        if (i < this.data.tag.levels.length) {
          level.checked = true;
        } else {
          level.checked = false;
        }
      });
    }
  }



  editTag() {
    const tag = this.data.tag;
    this.backendService.editTag(tag.id, this.data.projectId, this.selectedLevels, { description: this.description, chart: tag.chart, scope: this.scope(), methods: this.methods }).subscribe(result => {
      this.toastr.success(this.data.fromProfile && this.scopeMode !== 'local' && this.data.policy !== 'locked'
        ? 'Saved. Your standards reviewers will see the change as a proposal.' : 'Details updated successfully')
      this.dialogRef.close();
    });
  }

  submit(): void {
    if (!this.tagsOverflow() && this.tag) {
      // no class is an old-engine "AI class" any more (the engine was retired): AI finds classes through the
      // built-in detectors and the organisation's trained models
      const aiTag = false;
      const tag = this.tags.find(tag => tag.tag.toLowerCase() == this.tag.toLowerCase());
      if (tag && aiTag) {
        //update existing tag to AI tag
        tag.sensitivity = this.sensitivity;
        tag.aiTag = true;
        this.backendService.updateTagStatus(tag.id, this.data.projectId, tag).subscribe(() => {
          this.tag = '';
          this.description = '';
          this.sensitivity = false;
          this.selectedLevels = [];
          this.sensitivity = false;
          this.toastr.success("Features added successfully");
        });
      } else {
        this.backendService.addTag(this.tag, this.sensitivity, this.data.projectId, aiTag ? true : false,
          this.description, this.selectedLevels, this.chart, this.scope(), this.methods,
        ).subscribe(() => {
          this.tags = [
            { tag: this.tag, status: 'active', aiTag: aiTag, sensitivity: this.sensitivity, levels: this.selectedLevels },
            ...this.tags
          ];
          this.tag = '';
          this.description = '';
          this.chart = '',
            this.selectedLevels = [];
          this.sensitivity = false;
          this.localReason = ''; this.rollsUpTo = null; this.scopeMode = 'propose';
          this.toastr.success("Features added successfully.");

        });
      }

    }
  }

  chunkify(a, n, balanced) {
    if (n < 2)
      return [a];
    var len = a.length,
      out = [],
      i = 0,
      size;
    if (len % n === 0) {
      size = Math.floor(len / n);
      while (i < len) {
        out.push(a.slice(i, i += size));
      }
    }

    else if (balanced) {
      while (i < len) {
        size = Math.ceil((len - i) / n--);
        out.push(a.slice(i, i += size));
      }
    }
    else {
      n--;
      size = Math.floor(len / n);
      if (len % size === 0)
        size--;
      while (i < size * n) {
        out.push(a.slice(i, i += size));
      }
      out.push(a.slice(size * n));
    }
    return out;
  }
  getColor(index, total) {
    const chunks = this.chunkify(this.levels, total, true);
    const arr = chunks[index];
    return arr[Math.round((arr.length - 1) / 2)].color;

  }
  getTitle(index) {
    switch (index) {
      case 1:
        return this.selectedLevels[index - 1]?.title || 'low'
      case 2:
        return this.selectedLevels[index - 1]?.title || 'medium'
      case 3:
        return this.selectedLevels[index - 1]?.title || 'high'
      default:
        return this.selectedLevels[index - 1]?.title || "";
    }
  }

  selectedLevels = [];

  /**
   * Editing a class: findings store their level by number, so once any use the class its levels can't be
   * reordered or removed (that would change what those findings mean). A more severe level can always be added.
   */
  get canRestructure(): boolean { return !this.data.findingCount; }
  get showsCondition(): boolean { return this.selectedLevels.some(l => l.condition); }
  conditionLabel(l: any): string { return (CONDITIONS[l.condition] || CONDITIONS.unknown).label; }
  conditionColour(l: any): string { return (CONDITIONS[l.condition] || CONDITIONS.unknown).colour; }
  conditionInk(l: any): string { return inkOn(this.conditionColour(l)); }

  private renumber(): void {
    const n = this.selectedLevels.length;
    this.selectedLevels.forEach((l, i) => {
      l.level = i + 1;
      l.color = l.condition ? this.conditionColour(l) : this.getColor(i, n);   // without a condition, the colour follows the position
    });
    this.sensitiveLevel = n;
  }

  addMoreSevereLevel(): void {
    const top = this.selectedLevels[this.selectedLevels.length - 1];
    this.selectedLevels.push({ level: this.selectedLevels.length + 1, title: '', label: '', action: '', imageUrl: '',
                               ...(top?.condition ? { condition: top.condition } : {}) });
    this.renumber();
  }

  moveLevel(i: number, by: number): void {
    const j = i + by;
    if (!this.canRestructure || j < 0 || j >= this.selectedLevels.length) { return; }
    [this.selectedLevels[i], this.selectedLevels[j]] = [this.selectedLevels[j], this.selectedLevels[i]];
    this.renumber();
  }

  removeLevel(i: number): void {
    if (!this.canRestructure || this.selectedLevels.length < 2) { return; }
    this.selectedLevels.splice(i, 1);
    this.renumber();
  }

  addTable(index) {
    if (this.data.edit) {
      return;
    }
    this.sensitiveLevel = index;
    const levels = [];
    this.levels.forEach((level, i) => {
      if (i < index) {
        level.checked = true;
      } else {
        level.checked = false;
      }
    });
    for (var i = 1; i <= index; i++) {
      levels.push({
        color: this.getColor(i - 1, index),
        title: this.getTitle(i),
        action: this.selectedLevels[i - 1]?.action || '',
        level: i,
        imageUrl: this.selectedLevels[i - 1]?.imageUrl || '',
      })
    }
    this.selectedLevels = levels;

  }
  trackByIndex(index: number, obj: any): any {
    return index;
  }

  isSeverityLevelsValid() {
    if (this.sensitivity && this.selectedLevels.length && this.selectedLevels.filter(o => !o.title).length) {
      return false;
    }
    return true;
  }

  copyFeature(tag) {
    this.sensitivity = tag.sensitivity;
    this.selectedLevels = tag.levels;
    this.sensitiveLevel = tag.levels.length;
    this.levels.forEach((level, i) => {
      if (i < tag.levels.length) {
        level.checked = true;
      } else {
        level.checked = false;
      }
    });
  }

  index: number;
  changeImage(index) {
    this.isAdditional = false;
    this.index = index;
    document.getElementById('standard_image').click();
  }

  isAdditional: boolean = false;;
  additionalDocument() {
    this.isAdditional = true;
    document.getElementById('standard_image').click();
  }

  public isImageUploading$: BehaviorSubject<boolean> = new BehaviorSubject(false);

  /** A link to show a stored example image (its path, or an older record's download link, signed through the API). */
  private links = new Map<string, string | null>();
  imageLink(v: string): string | null {
    if (!v) { return null; }
    if (this.links.has(v)) { return this.links.get(v); }
    this.links.set(v, null);
    const m = /\/o\/([^?]+)/.exec(v);
    const path = m ? decodeURIComponent(m[1]) : (/^(https?:|data:|blob:)/.test(v) ? null : v);
    if (!path) { this.links.set(v, v); return v; }
    this.backendService.fileUrl(path).then(u => this.links.set(v, u), () => this.links.set(v, null));
    return null;
  }
  async fileChoose(event) {
    if (!event.target.files.length) { return };
    const file = event.target.files[0];
    this.isImageUploading$.next(true);
    if (file) {
      // stored through the platform API (functions/src/api/filelinks.ts, purpose class-image); the record keeps the path
      try {
        const { path: url } = await this.backendService.storeFile('class-image', file, file.name, file.type || 'image/jpeg', {});
        if (this.isAdditional) {
          if (this.data.edit) {
            this.data.tag.chart = url;
          }
          this.chart = url;
        } else {
          this.selectedLevels[this.index]['imageUrl'] = url;
        }
      } catch (e) {
        this.toastr?.error?.(`The image wasn't kept: ${(e as any)?.message || e}`);
      }
      this.isImageUploading$.next(false);
    }
  }
}
