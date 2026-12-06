import { Injectable } from '@angular/core';
import { ActiveToast, IndividualConfig, ToastrService } from 'ngx-toastr';

/**
 * How long each kind of pop-up stays (the pop-ups prototype): a short success ("Saved") 3 s, other successes 4 s,
 * information 5 s, warnings 7 s, errors 10 s. A call that sets its own timing keeps it. Provided in place of
 * ToastrService (app.module.ts), so every call gets these.
 */
@Injectable()
export class DdToastrService extends ToastrService {
  override success<P = unknown>(message?: string, title?: string, override?: Partial<IndividualConfig<P>>): ActiveToast<unknown> {
    return super.success(message, title, { timeOut: message ? 4000 : 3000, ...(override || {}) });
  }
  override warning<P = unknown>(message?: string, title?: string, override?: Partial<IndividualConfig<P>>): ActiveToast<unknown> {
    return super.warning(message, title, { timeOut: 7000, ...(override || {}) });
  }
  override error<P = unknown>(message?: string, title?: string, override?: Partial<IndividualConfig<P>>): ActiveToast<unknown> {
    return super.error(message, title, { timeOut: 10000, ...(override || {}) });
  }
}
