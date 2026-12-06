import { Component, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

/**
 * The classic image screen is retired: links to an inspection's image (/dashboard/projects/:id/images/:imageId,
 * from older screens, emails and reports) open it in the review workspace instead.
 */
@Component({
    selector: 'app-review-redirect', template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ReviewRedirectComponent {
  constructor(route: ActivatedRoute, router: Router) {
    const imageId = route.snapshot.paramMap.get('imageId');
    const projectId = route.parent.snapshot.paramMap.get('projectId');
    const finding = route.snapshot.queryParamMap.get('finding');
    router.navigate(['/dashboard/projects', projectId, 'review'], { queryParams: { item: `images_${imageId}`, ...(finding ? { finding } : {}) }, replaceUrl: true });
  }
}
