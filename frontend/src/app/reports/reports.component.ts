import { ChangeDetectionStrategy, Component, OnDestroy } from '@angular/core';
import { Observable, of, Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { Project } from '../projects/item/project.type';
import { BackendService } from '../services/backend.service';
import { GeneralService } from '../services/general.service';
import { UiService } from '../services/ui.service';

/**
 * An inspection's Reports tab: its reports, made from report templates (app-inspection-template; the reports plan).
 * Outside the inspection workspace, a picker of the inspection.
 */
@Component({
  selector: 'app-reports',
  templateUrl: './reports.component.html',
  styleUrls: ['./reports.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class ReportsComponent implements OnDestroy {
  projects$: Observable<Project[]> = of([]);
  private onDestroy$ = new Subject<void>();

  get selected(): string { return this.uiService.selectedProjectId; }
  set selected(value: string) { this.uiService.selectedProjectId = value; }

  constructor(public backendService: BackendService, public uiService: UiService, private generalService: GeneralService) {
    this.uiService.getProjectsEvent$.pipe(takeUntil(this.onDestroy$)).subscribe((projects: Project[]) => { this.projects$ = of(projects || []); });
  }

  getReadOnlyForCurrentUser(): boolean {
    const project = this.uiService.allProjects.find(o => o.id === this.uiService.selectedProjectId);
    return project ? this.generalService.getReadOnlyForCurrentUser(project) : false;
  }

  changeProject(id: string): void {
    this.selected = id;
    this.uiService.changeProjectEvent$.next();
  }

  ngOnDestroy(): void { this.onDestroy$.next(); this.onDestroy$.complete(); }
}
