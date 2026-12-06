import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { apiBaseUrl } from '../services/platform-api';
import { ASSET_CLASSES } from '../models/hierarchy';
import { SectionTab } from '../shared/section-tabs.component';

const COLS = ['name', 'source', 'measure', 'label', 'unit', 'factor', 'tag', 'measurement', 'high', 'highWarn', 'low', 'lowWarn', 'deadband'];
const EXAMPLE = `name,source,label,unit,tag,high,highWarn
Gearbox vibration,{asset}.GBX.VIB_RMS,Vibration (RMS),mm/s,Gearbox,10,7
Main bearing temperature,{asset}.MB.TEMP,Bearing temperature,°C,Main bearing,90,80
Hub anemometer,{asset}.MET.WS,,,,,`;

/**
 * Admin › Sensors and data feeds (functions/src/api/sensor-feeds.ts; docs/SENSOR-FEEDS.md): how the organisation's
 * systems send readings for many sensors at once (by their tags in those systems), the tags arriving that match no
 * sensor yet, the organisation's MQTT broker (functions/src/api/mqtt.ts), and mapping templates: the sensors a turbine
 * model or plant type has, applied to a fleet at once (and again after a change, so the fleet follows).
 */
@Component({
  selector: 'app-sensor-feeds-page',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sf">
      <app-crumbs [trail]="[{ label: 'Admin', link: '/dashboard/admin' }, { label: 'Sensors and data feeds' }]"></app-crumbs>
      <h1>Sensors and data feeds</h1>
      <p class="sub">Readings from your historian, SCADA or condition-monitoring systems, for many sensors at once, each found by its tag in your system (its source tag).
        A mapping template sets up the same sensors on every asset of a model or plant type.</p>
      <!-- one section at a time (shared/section-tabs.component.ts) -->
      <app-section-tabs [sections]="tabs" [(active)]="tab"></app-section-tabs>

      @if (tab === 'intake') {
      <section class="sf__card" id="intake" data-part="intake">
        <h2>Sending readings for many sensors</h2>
        @if (tier === 'community') {
          <p class="sub">On Community each sensor's readings go to its own address (Details › Sensors).</p><dd-upsell feature="sensor-feeds"></dd-upsell>
        } @else {
          <p class="sub">One call, up to 50,000 readings, as a service account (Sign-in and security › Service accounts, with <code>write:sensors</code>) given a role on the assets:</p>
          <pre class="sf__pre">{{ curl }}</pre>
        }
        <h3>Source tags arriving that match no sensor</h3>
        @if (!unknown.length) { <p class="sub" data-part="no-unknown">None in the last 30 days.</p> }
        @else {
          <p class="sub">Give a sensor this source tag (Details › Sensors, or a template) and its readings are kept from then on.</p>
          <table class="sf__table" data-part="unknown">
            <thead><tr><th>Source tag</th><th>Via</th><th>Readings</th><th>Last</th></tr></thead>
            <tbody>@for (u of unknown; track u.source) { <tr [attr.data-source]="u.source"><td><code>{{ u.source }}</code></td><td>{{ u.via }}</td><td>{{ u.readings }}</td><td>{{ when(u.lastAt) }}</td></tr> }</tbody>
          </table>
        }
      </section>
      }

      @if (tab === 'gateways') {
      <section class="sf__card" id="gateways" data-part="gateways">
        <h2>Gateways (deepdive Edge)</h2>
        <p class="sub">A small program on the site or in the plant's DMZ that reads your historian, OPC UA servers or MQTT and sends the readings here. It only connects out (no port opened on the site),
          it only reads (it has no way to write to a control system), and it keeps readings on its own disk while the link is down. The credentials to your systems stay on the gateway.</p>
        <!-- the teaser decides for itself (GET /v1/features): a lower edition, or a build without the paid features -->
        <dd-upsell feature="edge-gateways"></dd-upsell>
        @for (g of gw?.gateways || []; track g.id) {
          <div class="sf__tpl" [attr.data-gateway]="g.id" [attr.data-online]="g.online">
            <div class="sf__tplhead">
              <mat-icon class="dot" [class.on]="g.online">{{ g.online ? 'lan' : 'portable_wifi_off' }}</mat-icon>
              <b>{{ g.name }}</b>
              <span class="muted" data-part="gw-state">{{ g.online ? 'Online' : g.enrolled ? 'Offline' : 'Waiting to be enrolled' }}{{ g.status?.lastSeen ? ' · seen ' + when(g.status.lastSeen) : '' }}{{ g.status?.version ? ' · version ' + g.status.version : '' }}
                {{ g.status ? ' · ' + (g.status.sent?.readings || 0) + ' readings sent, ' + (g.status.buffer?.readings || 0) + ' waiting on it' : '' }}{{ g.status?.buffer?.dropped ? ', ' + g.status.buffer.dropped + ' dropped (buffer full)' : '' }}</span>
              <span class="grow"></span>
              @if (canEdit) {
                <button mat-button type="button" (click)="editGateway(g)" data-act="gw-edit">What it reads</button>
                <button mat-button type="button" (click)="enrolAgain(g)" data-act="gw-enrol">New enrolment code</button>
                <button mat-button type="button" (click)="removeGateway(g)" data-act="gw-remove">Remove</button>
              }
            </div>
            @if (g.certificate) {
              <p class="small" data-part="gw-cert"><mat-icon class="dot on">verified_user</mat-icon> Mutual TLS: its certificate until {{ day(g.certificate.expiresAt) }}{{ g.certificate.inUse ? '' : ' (not used yet)' }},
                renewed by itself 30 days before{{ g.rotateRequested ? ' · renewing at its next report' : '' }}
                @if (canEdit && !g.rotateRequested) { <button mat-button type="button" (click)="rotate(g)" data-act="gw-rotate" title="The gateway makes a new key and gets a new certificate at its next report (within a minute); the old one stops then">Rotate now</button> }
              </p>
            }
            @for (c of g.status?.connectors || []; track c.id) {
              <p class="small" [attr.data-connector]="c.id"><mat-icon class="dot" [class.on]="c.ok">{{ c.ok ? 'check_circle' : c.error ? 'error_outline' : 'hourglass_empty' }}</mat-icon> {{ c.id }}: {{ c.points }} points, {{ c.readings }} readings{{ c.lastRead ? ', last ' + when(c.lastRead) : (c.error ? '' : ', starting') }}{{ c.error ? ' · ' + c.error : '' }}</p>
            }
            @if (shownCode?.id === g.id) {
              <div class="sf__code" data-part="gw-code">
                <p class="small">Its one-time enrolment code (valid 24 hours, shown once): <code data-part="gw-code-value">{{ shownCode.code }}</code></p>
                <pre class="sf__pre">{{ runLine(shownCode.code) }}</pre>
              </div>
            }
            @if (gwForm?.id === g.id) {
              <div class="sf__form" data-part="gw-form">
                <label class="span">What it reads: its connectors, as JSON. Each: id, kind ({{ gw.kinds.join(', ') }}), settings (addresses; passwords stay on the gateway, in its secrets file), and points: source (the sensor's source tag), address (in your system), every (seconds).
                  <textarea rows="10" [(ngModel)]="gwForm.json" [ngModelOptions]="{ standalone: true }" data-field="gw-connectors"></textarea></label>
                <div class="row span">
                  <button mat-flat-button color="primary" type="button" (click)="saveGateway(g)" [disabled]="busy" data-act="gw-save">Save</button>
                  <button mat-button type="button" (click)="gwForm = null">Cancel</button>
                </div>
              </div>
            }
          </div>
        }
        @if (gw && !gw.gateways.length) { <p class="sub" data-part="no-gateways">None yet.</p> }
        @if (canEdit && gw?.tier === 'enterprise') {
          <div class="row">
            <input class="sf__name" [(ngModel)]="newGatewayName" [ngModelOptions]="{ standalone: true }" placeholder="e.g. Hornsea substation DMZ" data-field="gw-name">
            <button mat-stroked-button type="button" (click)="addGateway()" [disabled]="busy || !newGatewayName" data-act="gw-add"><mat-icon>add</mat-icon> Add a gateway</button>
          </div>
        }
      </section>
      }

      @if (tab === 'mqtt') {
      <section class="sf__card" id="mqtt" data-part="mqtt">
        <h2>MQTT</h2>
        <p class="sub">The platform subscribes to your MQTT broker (HiveMQ, Mosquitto, EMQX, AWS IoT, an Ignition or Kepware MQTT module) as a client: your side opens no port towards it.
          Each topic is a sensor's source tag; a message is a number, <code>{{ '{' }}"v": 3.2, "t": …{{ '}' }}</code>, a list of those, or an object of several values (each field its own source: topic/field).</p>
        <dd-upsell feature="mqtt"></dd-upsell>
        @if (mq && tier !== 'community') {
          @if (mq.status) {
            <p class="small" data-part="mqtt-status" [attr.data-connected]="mq.status.connected">
              <mat-icon class="dot" [class.on]="mq.status.connected">{{ mq.status.connected ? 'link' : 'link_off' }}</mat-icon>
              {{ mq.status.connected ? 'Connected' : 'Not connected' }}{{ mq.status.since && mq.status.connected ? ' since ' + when(mq.status.since) : '' }} ·
              {{ mq.status.messages }} messages, {{ mq.status.readings }} readings kept{{ mq.status.lastMessageAt ? ', the last ' + when(mq.status.lastMessageAt) : '' }}
              {{ mq.status.lastError ? ' · ' + mq.status.lastError : '' }}</p>
          }
          <div class="sf__form" data-part="mqtt-form">
            <label class="span">Broker<input [(ngModel)]="mq.url" [ngModelOptions]="{ standalone: true }" placeholder="mqtts://broker.example.com:8883" data-field="mqtt-url"></label>
            <label>User name<input [(ngModel)]="mq.username" [ngModelOptions]="{ standalone: true }" data-field="mqtt-user"></label>
            <label>Password<input type="password" [(ngModel)]="mq.passwordIn" [ngModelOptions]="{ standalone: true }" [placeholder]="mq.passwordSet ? 'kept (…' + mq.passwordLast4 + '): type to change' : ''" data-field="mqtt-password"></label>
            <label>Client id (optional)<input [(ngModel)]="mq.clientId" [ngModelOptions]="{ standalone: true }" data-field="mqtt-client"></label>
            <label class="span">Topics, one a line (+ is one level, # the rest)<textarea rows="2" [(ngModel)]="mq.topicsText" [ngModelOptions]="{ standalone: true }" placeholder="plant/#" data-field="mqtt-topics"></textarea></label>
            <label title="Left off the topic before it is matched with source tags, e.g. spBv1.0/ or site1/">Drop from the topic (optional)<input [(ngModel)]="mq.stripPrefix" [ngModelOptions]="{ standalone: true }" data-field="mqtt-strip"></label>
            <label class="chk"><input type="checkbox" [(ngModel)]="mq.enabled" [ngModelOptions]="{ standalone: true }" data-field="mqtt-enabled"> On</label>
            <div class="row span">
              <button mat-flat-button color="primary" type="button" (click)="saveMqtt()" [disabled]="busy || !canEdit" data-act="mqtt-save">Save</button>
              <button mat-stroked-button type="button" (click)="testMqtt()" [disabled]="busy || !canEdit" data-act="mqtt-test">Test</button>
              @if (mq.saved) { <button mat-button type="button" (click)="removeMqtt()" [disabled]="busy || !canEdit" data-act="mqtt-remove">Remove</button> }
              @if (!canEdit) { <span class="muted">Its administrators set this up.</span> }
            </div>
          </div>
          @if (mqTest) {
            <div data-part="mqtt-tested">
              @if (mqTest.ok) { <p class="small">Connected; {{ mqTest.topics.length }} topic{{ mqTest.topics.length === 1 ? '' : 's' }} in 5 seconds{{ mqTest.topics.length ? ':' : ' (nothing published then)' }}</p> }
              @else { <p class="small err">{{ mqTest.error }}</p> }
              @for (t of mqTest.topics; track t.topic) { <p class="small"><code>{{ t.topic }}</code> &nbsp;<span class="muted">{{ t.sample }} → {{ t.readings }} reading{{ t.readings === 1 ? '' : 's' }}</span></p> }
            </div>
          }
          @if (mq.status?.topics?.length) {
            <h3>Topics arriving</h3>
            <table class="sf__table" data-part="mqtt-topics"><thead><tr><th>Topic</th><th>Messages</th></tr></thead>
              <tbody>@for (t of mq.status.topics.slice(0, 20); track t.topic) { <tr><td><code>{{ t.topic }}</code></td><td>{{ t.messages }}</td></tr> }</tbody></table>
          }
        }
      </section>
      }

      @if (tab === 'templates') {
      <section class="sf__card" id="templates" data-part="templates">
        <h2>Mapping templates</h2>
        <p class="sub">The sensors one model or plant type has, with their source tag as a pattern (<code>{{ '{' }}asset{{ '}' }}</code> is each asset's code),
          the tag they are at, unit and limits. Applied to assets: the missing sensors are made and those that differ changed; none are removed.
          Apply again after changing it and the whole fleet follows.</p>
        @for (t of templates; track t.id) {
          <div class="sf__tpl" [attr.data-template]="t.id">
            <div class="sf__tplhead">
              <b>{{ t.name }}</b>
              <span class="muted">{{ t.sensors.length }} sensor{{ t.sensors.length === 1 ? '' : 's' }}{{ t.assetClass ? ' · ' + className(t.assetClass) : '' }}{{ t.model ? ' · ' + t.model : '' }} · on {{ t.appliedTo.length }} asset{{ t.appliedTo.length === 1 ? '' : 's' }}</span>
              <span class="grow"></span>
              @if (canEdit) { <button mat-stroked-button type="button" (click)="startApply(t)" data-act="tpl-apply"><mat-icon>playlist_add_check</mat-icon> Apply to assets</button> }
              @if (canEdit) {
                <button mat-button type="button" (click)="edit(t)" data-act="tpl-edit">Change</button>
                <button mat-button type="button" (click)="remove(t)" data-act="tpl-remove">Remove</button>
              }
            </div>
            @if (applying?.id === t.id) {
              <div class="sf__apply" data-part="apply">
                <p class="sub">The assets to set up{{ t.assetClass ? ' (' + className(t.assetClass) + ')' : '' }}, and what <code>{{ '{' }}asset{{ '}' }}</code> stands for in their source tags:</p>
                @for (a of applyAssets; track a.id) {
                  <label class="sf__asset" [attr.data-asset]="a.id"><input type="checkbox" [(ngModel)]="a.on" [ngModelOptions]="{ standalone: true }">
                    <span>{{ a.name }}</span><input class="code" [(ngModel)]="a.code" [ngModelOptions]="{ standalone: true }" placeholder="code" data-field="asset-code"></label>
                }
                @if (!applyAssets.length) { <p class="sub">None of your assets are of this kind.</p> }
                <div class="row">
                  <button mat-stroked-button type="button" (click)="preview(t)" [disabled]="busy || !chosen.length" data-act="tpl-preview">Preview</button>
                  <button mat-flat-button color="primary" type="button" (click)="apply(t)" [disabled]="busy || !plan || plan.errors?.length || plan.message" data-act="tpl-do">Apply</button>
                  <button mat-button type="button" (click)="applying = null; plan = null">Cancel</button>
                </div>
                @if (plan) {
                  <div data-part="plan">
                    <p class="small">{{ plan.would?.make }} to make, {{ plan.would?.change }} to change{{ plan.message ? ': ' + plan.message : '' }}</p>
                    @for (e of plan.errors?.slice(0, 12); track $index) { <p class="small err">{{ e }}</p> }
                    @for (p of plan.plan; track p.assetId) {
                      <p class="small" [attr.data-plan-asset]="p.assetId"><b>{{ p.assetName }}</b> ({{ p.code }}): {{ p.make.length }} new, {{ p.change.length }} changed, {{ p.same }} as they are
                        @if (p.make.length) { <span class="muted"> · {{ sources(p.make) }}</span> }</p>
                    }
                  </div>
                }
              </div>
            }
          </div>
        }
        @if (!templates.length && !form) { <p class="sub" data-part="no-templates">None yet.</p> }
        @if (form) {
          <div class="sf__form" data-part="tpl-form">
            <label>Name<input [(ngModel)]="form.name" [ngModelOptions]="{ standalone: true }" placeholder="e.g. Vestas V90" data-field="tpl-name"></label>
            <label>Kind of asset<select [(ngModel)]="form.assetClass" [ngModelOptions]="{ standalone: true }" data-field="tpl-class">
              <option [ngValue]="null">any</option>
              @for (c of classes; track c.id) { <option [ngValue]="c.id">{{ c.word.singular }}</option> }</select></label>
            <label>Model or type<input [(ngModel)]="form.model" [ngModelOptions]="{ standalone: true }" placeholder="e.g. V90-3.0 MW" data-field="tpl-model"></label>
            <label class="span">Its sensors: a header row, then a sensor a row. Columns: {{ cols }} (measure: a weather measurement; or label and unit; tag: the tag's name or code on each asset)
              <textarea rows="8" [(ngModel)]="form.csv" [ngModelOptions]="{ standalone: true }" data-field="tpl-csv"></textarea></label>
            <div class="row span">
              <button mat-flat-button color="primary" type="button" (click)="save()" [disabled]="busy" data-act="tpl-save">{{ form.id ? 'Save' : 'Add' }}</button>
              <button mat-button type="button" (click)="form = null">Cancel</button>
            </div>
          </div>
        }
        @if (canEdit && !form) { <div class="row"><button mat-stroked-button type="button" (click)="newTemplate()" data-act="tpl-new"><mat-icon>add</mat-icon> New template</button></div> }
      </section>
      }
    </div>
  `,
  styles: [`
    .sf { max-width: 1100px; padding: 8px 0 32px; display: grid; gap: 14px; }
    h1 { margin: 0; font-size: 1.4rem; } h2 { margin: 0; font-size: 1.05rem; } h3 { margin: 6px 0 0; font-size: .92rem; }
    .sub { color: var(--dd-ink-2); font-size: .86rem; margin: 0; max-width: 95ch; } .muted { color: var(--dd-ink-2); font-size: .8rem; }
    .small { font-size: .8rem; margin: 2px 0; } .err { color: var(--dd-danger, #b3261e); }
    .sf__card { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: var(--dd-radius); padding: 14px 16px; display: grid; gap: 10px; }
    .sf__pre { background: var(--dd-raised); border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px; font-size: .74rem; white-space: pre-wrap; word-break: break-all; margin: 0; }
    .sf__table { border-collapse: collapse; font-size: .84rem; } .sf__table th { text-align: left; font-size: .72rem; color: var(--dd-ink-3); padding: 4px 10px 4px 0; }
    .sf__table td { padding: 4px 10px 4px 0; border-top: 1px solid var(--dd-line); }
    .sf__tpl { border: 1px solid var(--dd-line); border-radius: 8px; padding: 8px 10px; display: grid; gap: 8px; }
    .sf__tplhead { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; } .grow { flex: 1; }
    .sf__apply { display: grid; gap: 6px; border-top: 1px dashed var(--dd-line); padding-top: 8px; }
    .sf__asset { display: flex; gap: 8px; align-items: center; font-size: .86rem; } .sf__asset span { min-width: 260px; }
    .sf__asset .code, .sf__form input, .sf__form select, .sf__form textarea { padding: 5px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: var(--dd-ink); font: inherit; font-size: .86rem; }
    .sf__form textarea { font-family: var(--dd-mono, monospace); font-size: .78rem; }
    .sf__form { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; border: 1px dashed var(--dd-line); border-radius: 8px; padding: 10px; }
    .sf__form label { display: flex; flex-direction: column; gap: 2px; font-size: .78rem; color: var(--dd-ink-2); } .span { grid-column: 1 / -1; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .sf__name { padding: 5px 8px; border: 1px solid var(--dd-line); border-radius: 6px; background: transparent; color: var(--dd-ink); font: inherit; min-width: 280px; }
    .sf__code { border-top: 1px dashed var(--dd-line); padding-top: 6px; }
    .chk { flex-direction: row !important; align-items: center; gap: 6px !important; } .dot { font-size: 16px; width: 16px; height: 16px; vertical-align: middle; color: var(--dd-ink-3); }
    .dot.on { color: #2e7d32; }
  `],
})
export class SensorFeedsPageComponent implements OnInit, OnDestroy {
  /** The open section (#key in the address). */
  tab = 'intake';
  get tabs(): SectionTab[] {
    const offline = (this.gw?.gateways || []).filter((g: any) => g.enrolled && !g.online).length;
    const mqttDown = !!(this.mq?.saved && this.mq?.status && !this.mq.status.connected);
    return [
      { key: 'intake', label: 'Sending readings', icon: 'input', badge: this.unknown.length || null, hint: this.unknown.length
          ? `${this.unknown.length} source tag${this.unknown.length === 1 ? '' : 's'} arriving that match no sensor: give sensors those tags.` : 'Readings for many sensors at once, by their tags in your systems.' },
      { key: 'gateways', label: 'Gateways', icon: 'router', badge: offline || (this.gw?.gateways?.length || null), hot: offline > 0,
        hint: offline ? `${offline} gateway${offline === 1 ? ' is' : 's are'} offline.` : 'deepdive Edge on your sites: reads your historians, OPC UA and MQTT, read-only, outbound only.' },
      { key: 'mqtt', label: 'MQTT', icon: 'hub', badge: mqttDown ? 'off' : null, hot: mqttDown,
        hint: mqttDown ? 'Set up but not connected to your broker: see why below.' : 'Your MQTT broker, read by the platform as a client.' },
      { key: 'templates', label: 'Mapping templates', icon: 'schema', badge: this.templates.length || null, hint: 'The sensors a model or plant type has, applied to a fleet at once.' },
    ];
  }
  templates: any[] = [];
  unknown: any[] = [];
  canEdit = false;
  tier = '';
  form: any = null;
  applying: any = null;
  applyAssets: any[] = [];
  plan: any = null;
  busy = false;
  readonly cols = COLS.join(', ');
  readonly classes = ASSET_CLASSES;
  private get api() { return this.backend.platformApi.environment; }
  private get orgId(): string { return this.org.organisation?.id; }
  constructor(private backend: BackendService, private org: OrgContextService, private ui: UiService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  /** Gateways and the MQTT intake report every half minute: their state kept current while the page is open. */
  private refresh: any = null;
  ngOnInit(): void { this.load(); this.refresh = setInterval(() => { if (this.orgId && !this.gwForm) { this.loadGateways(); } if (this.orgId && this.mq?.saved) { this.api.mqtt(this.orgId).then(r => { if (this.mq) { this.mq.status = r.status; this.cd.markForCheck(); } }).catch(() => null); } }, 30000); }
  ngOnDestroy(): void { clearInterval(this.refresh); }
  load(): void {
    if (!this.orgId) { setTimeout(() => this.load(), 500); return; }
    this.api.sensorTemplates(this.orgId).then(r => { this.templates = r.templates || []; this.canEdit = !!r.canEdit; this.tier = r.allowance?.tier || ''; this.cd.markForCheck(); }).catch(() => null);
    this.api.unknownSources(this.orgId).then(r => { this.unknown = r.sources || []; this.cd.markForCheck(); }).catch(() => null);
    this.loadMqtt();
    this.loadGateways();
  }
  gw: any = null;
  gwForm: any = null;
  shownCode: any = null;
  newGatewayName = '';
  loadGateways(): void { this.api.gateways(this.orgId).then(r => { this.gw = r; this.cd.markForCheck(); }).catch(() => { this.gw = null; }); }
  runLine(code: string): string {
    return `docker run -d --name deepdive-edge --restart unless-stopped -v deepdive-edge:/data \\\n  -e DEEPDIVE_URL=${apiBaseUrl()} -e ENROL_CODE=${code} deepdive-edge`;
  }
  addGateway(): void {
    this.busy = true;
    this.api.addGateway(this.orgId, { name: this.newGatewayName })
      .then(r => { this.newGatewayName = ''; this.shownCode = { id: r.gateway.id, code: r.enrolment.code }; this.loadGateways(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not add it')).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  enrolAgain(g: any): void {
    this.api.newEnrolment(g.id).then(r => { this.shownCode = { id: g.id, code: r.enrolment.code }; this.cd.markForCheck(); }).catch(e => this.toastr.error('', e?.message || 'Could not'));
  }
  editGateway(g: any): void {
    this.gwForm = this.gwForm?.id === g.id ? null : { id: g.id, json: JSON.stringify(g.connectors?.length ? g.connectors
      : [{ id: 'historian', kind: 'simulated', settings: {}, points: [{ source: 'WTG01.GBX.VIB_RMS', address: 'sine:2:600:4', every: 10 }] }], null, 2) };
  }
  saveGateway(g: any): void {
    let connectors: any;
    try { connectors = JSON.parse(this.gwForm.json); } catch (e: any) { this.toastr.error('', `Not JSON: ${e.message}`); return; }
    this.busy = true;
    this.api.updateGateway(g.id, { connectors }).then(() => { this.gwForm = null; this.toastr.success('', 'Saved: the gateway picks it up within a minute'); this.loadGateways(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save it')).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  day(t: string): string { return t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  rotate(g: any): void {
    this.api.rotateGatewayCertificate(g.id).then(() => { this.toastr.success('', 'It renews its certificate at its next report'); this.loadGateways(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not'));
  }
  removeGateway(g: any): void {
    if (!confirm(`Remove the gateway ${g.name}? Its service account is revoked at once: it can't send any more.`)) { return; }
    this.api.removeGateway(g.id).then(() => { this.loadGateways(); }).catch(e => this.toastr.error('', e?.message || 'Could not remove it'));
  }
  mq: any = null;
  mqTest: any = null;
  loadMqtt(): void {
    this.api.mqtt(this.orgId).then(r => {
      const m = r.mqtt || {};
      this.mq = { url: m.url || '', username: m.username || '', clientId: m.clientId || '', topicsText: (m.topics || []).join('\n'), stripPrefix: m.stripPrefix || '',
                  enabled: r.mqtt ? m.enabled !== false : true, passwordSet: !!m.passwordSet, passwordLast4: m.passwordLast4, passwordIn: '', saved: !!r.mqtt, status: r.status };
      this.cd.markForCheck();
    }).catch(() => { this.mq = null; });
  }
  private mqBody(): any {
    const m = this.mq;
    return { url: m.url, username: m.username, clientId: m.clientId, topics: m.topicsText.split('\n').map((t: string) => t.trim()).filter(Boolean), stripPrefix: m.stripPrefix,
             enabled: m.enabled, ...(m.passwordIn ? { password: m.passwordIn } : {}) };
  }
  saveMqtt(): void {
    this.busy = true;
    this.api.setMqtt(this.orgId, this.mqBody()).then(() => { this.toastr.success('', 'Saved: the intake picks it up within half a minute'); this.loadMqtt(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save it')).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  testMqtt(): void {
    this.busy = true; this.mqTest = null;
    this.api.testMqtt(this.orgId, this.mqBody()).then(r => { this.mqTest = r; })
      .catch(e => this.toastr.error('', e?.message || 'Could not test it')).finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  removeMqtt(): void {
    if (!confirm('Stop the MQTT intake and forget the broker and its password?')) { return; }
    this.api.removeMqtt(this.orgId).then(() => { this.mqTest = null; this.loadMqtt(); }).catch(e => this.toastr.error('', e?.message || 'Could not remove it'));
  }
  get curl(): string {
    return `curl -X POST ${apiBaseUrl()}/v1/orgs/${this.orgId}/readings \\\n  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\\n  -d '{"readings": [{"source": "WTG01.GBX.VIB_RMS", "t": "${new Date().toISOString().slice(0, 16)}:00Z", "v": 3.2},\n                {"source": "WTG01.MB.TEMP", "t": "${new Date().toISOString().slice(0, 16)}:00Z", "v": 61.5}]}'`;
  }
  className(id: string): string { return ASSET_CLASSES.find(c => c.id === id)?.word.singular || id; }
  when(t: string): string { return new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  sources(list: any[]): string { return list.slice(0, 4).map(m => m.source || m.name).join(', ') + (list.length > 4 ? ` and ${list.length - 4} more` : ''); }

  newTemplate(): void { this.form = { name: '', assetClass: null, model: '', csv: EXAMPLE }; }
  edit(t: any): void { this.form = { id: t.id, name: t.name, assetClass: t.assetClass, model: t.model, csv: toCsv(t.sensors) }; }
  save(): void {
    const f = this.form, body = { name: f.name, assetClass: f.assetClass, model: f.model, csv: f.csv };
    this.busy = true;
    (f.id ? this.api.updateSensorTemplate(f.id, body) : this.api.addSensorTemplate(this.orgId, body))
      .then(() => { this.form = null; this.toastr.success('', 'Saved'); this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  remove(t: any): void {
    if (!confirm(`Remove the template ${t.name}? Its sensors stay.`)) { return; }
    this.api.removeSensorTemplate(t.id).then(() => this.load()).catch(e => this.toastr.error('', e?.message || 'Could not remove it'));
  }

  startApply(t: any): void {
    this.plan = null;
    if (this.applying?.id === t.id) { this.applying = null; return; }
    this.applying = t;
    const done = new Map((t.appliedTo || []).map((a: any) => [a.assetId, a.code]));
    this.applyAssets = (this.ui.allAssets || [])
      .filter((a: any) => !a.deleted && a.domain === this.orgId && (!t.assetClass || (a.assetClass || a.assetType) === t.assetClass))
      .sort((a: any, b: any) => String(a.assetName).localeCompare(String(b.assetName), undefined, { numeric: true }))
      .map((a: any) => ({ id: a.id, name: a.assetName, code: done.get(a.id) || a.code || a.assetName, on: done.has(a.id) }));
  }
  get chosen(): any[] { return this.applyAssets.filter(a => a.on).map(a => ({ assetId: a.id, code: a.code })); }
  preview(t: any): void {
    this.busy = true;
    this.api.applySensorTemplate(t.id, this.chosen, true).then(r => { this.plan = r; })
      .catch(e => this.toastr.error('', e?.message || 'Could not check it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
  apply(t: any): void {
    this.busy = true;
    this.api.applySensorTemplate(t.id, this.chosen, false)
      .then(r => { this.toastr.success('', `${r.made} sensors made, ${r.changed} changed`); this.applying = null; this.plan = null; this.load(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not apply it'))
      .finally(() => { this.busy = false; this.cd.markForCheck(); });
  }
}

/** A template's rows as the CSV the form edits. */
function toCsv(rows: any[]): string {
  const cell = (v: any) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const used = COLS.filter(c => rows.some(r => valueOf(r, c) !== null && valueOf(r, c) !== '' && !(c === 'factor' && valueOf(r, c) === 1)));
  return [used.join(','), ...rows.map(r => used.map(c => cell(valueOf(r, c))).join(','))].join('\n');
}
function valueOf(r: any, c: string): any {
  if (['high', 'highWarn', 'low', 'lowWarn', 'deadband'].includes(c)) { return r.limits?.[c] ?? null; }
  if (c === 'label' || c === 'unit') { return r.measure ? null : r[c]; }
  return r[c] ?? null;
}
