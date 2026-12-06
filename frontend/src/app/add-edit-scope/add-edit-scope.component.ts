import { Component, OnInit, Inject, ViewChild, OnDestroy, AfterViewInit, ElementRef, Input, Optional, ChangeDetectionStrategy } from '@angular/core';
import { MatDialogRef, MatDialog, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatProgressButtonOptions } from '../shared/progress-button';
import { BehaviorSubject, Subscription } from 'rxjs';
import { BackendService } from '../services/backend.service';
import { v4 as uuidv4 } from 'uuid';
import { ToastrService } from 'ngx-toastr';
declare var Jodit: any;
@Component({
    selector: 'app-add-edit-scope',
    templateUrl: './add-edit-scope.component.html',
    styleUrls: ['./add-edit-scope.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AddEditScopeComponent implements OnInit, AfterViewInit, OnDestroy {
  /** Shown inside a page (the inspection's Details) rather than as a dialog. */
  @Input() project: any;
  @ViewChild('uploadProgressBar') uploadProgressBar: any;
  @ViewChild('documentDialog') documentDialog: any;
  @ViewChild('scopeEditor') editorDialog: ElementRef;

  documentDialogRef: any;
  tabView = 'scope';
  public scope: string;
  projectDocuments = new Subscription();
  documents = [];
  certificates = [];
  public createBtnOptions: MatProgressButtonOptions = {
    active: false,
    text: 'Save',
    raised: true,
    spinnerSize: 24,
    buttonColor: 'primary',
    spinnerColor: 'primary',
    mode: 'indeterminate',
    customClass: 'text-uppercase'
  };
  progressBar = 0;
  private editor: any;

  constructor(
    @Optional() @Inject(MAT_DIALOG_DATA) public data: any,
    public backend: BackendService,
    @Optional() public dialogRef: MatDialogRef<AddEditScopeComponent>,
    private dialog: MatDialog,
    private toastr: ToastrService,
  ) {

  }

  get embedded(): boolean { return !this.dialogRef; }

  ngOnInit(): void {
    if (!this.data) { this.data = { project: this.project }; }
    this.projectDocuments = this.backend.getProjectDocuments(this.data.project.id).subscribe(response => {
      this.certificates = response.filter(o => o.isCertificate)
      this.documents = response.filter(o => !o.isCertificate);
    });
  }

  ngAfterViewInit() {
    this.scope = this.data.project.projectScope;
    this.initializeJodit(this.scope);
  }

  close(): void {
    this.dialogRef.close(false);
  }

  scopeUpdate(name): void {
    // the editor reports changes after a short delay: take what it holds now
    if (this.editor) { name = this.scope = this.editor.value; }
    if (name) {
      this.createBtnOptions.active = true;
      this.backend.scopeUpdate(this.data.project.id, this.scope).then(() => {
        this.createBtnOptions.active = false;
        this.toastr.success("Scope updated.")
      });
    }
  }

  delete(id) {
    this.backend.deleteProjectDocuments(this.data.project.id, id).then(() => { });
  }

  ngOnDestroy() {
    this.projectDocuments.unsubscribe();
  }

  public isImageUploading$: BehaviorSubject<boolean> = new BehaviorSubject(false);
  async fileChoose(event) {
    if (!event.target.files.length) { return };
    const file = event.target.files[0];
    this.isImageUploading$.next(true);
    const tabView = this.tabView;
    // through the platform API's upload link once files are off Firebase (functions/src/api/filelinks.ts)
    const projectId = this.data.project.id;
    this.backend.storeFile('project-document', file, file.name, file.type || 'application/pdf', { projectId },
                           () => `project-documents/${uuidv4()}`)
      .then(r => {
        this.progressBar = 0;
        this.isImageUploading$.next(false);
        this.documentDialogRef = this.dialog.open(this.documentDialog, {
          panelClass: 'no-border-radius-dialog',
          disableClose: true,
          data: { projectId, url: r.link, fileName: file.name, isCertificate: tabView === 'certificate' },
        });
      })
      .catch(e => {
        this.progressBar = 0;
        this.isImageUploading$.next(false);
        this.toastr.error(`Could not upload: ${e?.message || e}`);
      });
  }

  encode(url: string) {
    return encodeURIComponent(url);
  }


  handleAdd() {
    document.getElementById('documents').click();
  }

  handleAddCertificates() {
    document.getElementById('certificates').click();
  }

  saveDocument(data) {
    this.backend.addProjectDocuments(this.data.project.id, {
      url: data.url,
      fileName: data.fileName,
      isCertificate: data.isCertificate,
      documentName: data.documentName
    }).then(() => {
      this.documentDialogRef.close();
    });
  }

  /** Open the document itself (a Word file downloads); never through an outside viewer, which would get its link. */
  openDoc(document) {
    window.open(document.url, '_blank', 'noopener');
  }

  includeToReport(checked, type) {
    this.backend.includeCertificate(this.data.project.id, {
      [type]: checked,
    }).then(() => {});
  }

  initializeJodit(content) {
    const editorElement = this.editorDialog.nativeElement;
    const editor = this.editor = Jodit.make(editorElement, {
      toolbar: true,
      buttons: [
        'bold',         // Bold (B)
        'italic',       // Italic (I)
        'ul',           // Bullet List
        'ol',           // Numbered List
        'paragraph',    // Block Quote
        'undo',         // Undo
        'redo'          // Redo
      ],
      removeButtons: ['underline', 'strikethrough', 'link', 'image', 'table', 'align', 'font', 'fontsize', 'brush', 'source'],
      toolbarAdaptive: false,
      showXPathInStatusbar: false
    });
    editor.value = content;
    editor.events.on('change', () => {
      this.scope = editor.value;
    });
  }

}