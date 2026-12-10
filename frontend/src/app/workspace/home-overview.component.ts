import { EXPOSURE_BANDS } from '../models/fleet-exposure';
import { AfterViewChecked, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Input, OnChanges, OnDestroy, OnInit, ViewChild, TemplateRef } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { startNewAsset } from './asset-form-page.component';
import { InviteDialogComponent } from './invite-dialog.component';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { CONDITIONS, inkOn } from '../models/condition';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { ATTRIBUTION as MAP_ATTRIBUTION, TILES as MAP_TILES } from '../shared/location-picker';
import { attentionOrder, BAR_ORDER, conditionOf, ConditionKey, dueDaysOf, dueText, findingsOf, isOverdue, Rollup, rollup } from './home-rollup';

declare const L: any;

type View = 'cards' | 'map' | 'list';
interface GroupCard { key: string; kind: 'client' | 'site'; title: string; sub: string; page: any[] | null; drill: Record<string, string>; assets: any[]; r: Rollup;
                      lat: number | null; lon: number | null; empty?: boolean; }
interface KindSection { key: string; title: string; icon: string; assets: any[]; attention: any[]; healthy: any[]; r: Rollup; }

const VIEW_KEY = 'deepdive.homeView';
const num = (v: any): number | null => v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);

/**
 * Home's overview (workspace/home.component.ts): the organisation's assets as cards (the default), on a map or as a list,
 * at the organisation's starting level: clients (a service provider), sites (an owner with sites) or assets. Every
 * client and site card, map pin and list group rolls up all the assets under it (home-rollup.ts): how many are in each
 * condition, overdue, due soon or getting worse, the worst one and the next inspection due. Opening a card goes a
 * level down on the same page (client → its sites → a site's assets, grouped by kind, those needing attention first);
 * the level and view are in the address (?client=, ?site=, ?view=), so Back works. One search and filter bar for all
 * three views. The view chosen is remembered on this device.
 *
 * The same overview is a client's and a site's own page (client-page, site-page: fixedClient / fixedSite), so every
 * way to a client or site (Home, the breadcrumbs, Admin › Clients and sites, links) shows the same Cards, Map and List.
 * There, a site card opens that site's page, and the page's own header and breadcrumbs stand in for the overview's
 * back button, levels and banner; the "getting worse" and severe-weather marks are loaded by the overview itself.
 */
@Component({
  selector: 'app-home-overview',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <section class="ho" aria-label="Overview">
      <div class="ho__bar">
        <!-- 2: a clear way back and where you are among the levels -->
        @if (crumbs.length && !fixed) {
          <button type="button" class="back" (click)="go(backDrill)" data-crumb="top" [attr.aria-label]="backLabel"><mat-icon>arrow_back</mat-icon>{{ backLabel }}</button>
        }
        @if (levels.length > 1 && !fixed) {
          <ol class="levels" data-part="levels" aria-label="Levels">
            @for (l of levels; track l.key; let i = $index; let last = $last) {
              <li [class.on]="i === levelIndex" [class.done]="i < levelIndex" [attr.data-level]="l.key" [attr.aria-current]="i === levelIndex ? 'step' : null">
                @if (i < levelIndex) { <a (click)="goLevel(i)">{{ l.label }}</a> } @else { <span>{{ l.label }}</span> }
              </li>
              @if (!last) { <li class="sep" aria-hidden="true"><mat-icon>chevron_right</mat-icon></li> }
            }
          </ol>
        }
        <span class="spacer"></span>
        <div class="ho__views" role="tablist" aria-label="View">
          @for (v of views; track v.key) {
            <button type="button" role="tab" [attr.aria-selected]="view === v.key" [class.on]="view === v.key" (click)="setView(v.key)" [attr.data-view]="v.key">
              <mat-icon>{{ v.icon }}</mat-icon> {{ v.label }}</button>
          }
        </div>
      </div>

      <div class="ho__filters" role="search">
        <label class="search"><mat-icon>search</mat-icon>
          <input [(ngModel)]="q" (ngModelChange)="refresh()" [placeholder]="'Search ' + searchWords" aria-label="Search" data-filter="q"></label>
        @if (clientOptions.length > 1) {
          <select [(ngModel)]="fClient" (ngModelChange)="refresh()" aria-label="Client" data-filter="client">
            <option value="">All {{ org.label('client', true).toLowerCase() }}</option>
            @for (o of clientOptions; track o.id) { <option [value]="o.id">{{ o.name }}</option> }
          </select>
        }
        @if (siteOptions.length > 1) {
          <select [(ngModel)]="fSite" (ngModelChange)="refresh()" aria-label="Site" data-filter="site">
            <option value="">All {{ org.label('site', true).toLowerCase() }}</option>
            @for (o of siteOptions; track o.id) { <option [value]="o.id">{{ o.name }}</option> }
          </select>
        }
        @if (kindOptions.length > 1) {
          <select [(ngModel)]="fKind" (ngModelChange)="refresh()" aria-label="Kind of asset" data-filter="kind">
            <option value="">All kinds</option>
            @for (o of kindOptions; track o.id) { <option [value]="o.id">{{ o.name }}</option> }
          </select>
        }
        <select [(ngModel)]="fCondition" (ngModelChange)="refresh()" aria-label="Condition" data-filter="condition">
          <option value="">Any condition</option>
          @for (k of barOrder; track k) { <option [value]="k">{{ cond(k).label }}</option> }
        </select>
        <label class="check"><input type="checkbox" [(ngModel)]="fOverdue" (ngModelChange)="refresh()" data-filter="overdue"> Overdue only</label>
        @if (filtered) { <button type="button" class="link" (click)="clear()" data-act="clear-filters">Clear</button> }
      </div>

      <!-- 1: inside a client or site, a banner for it (its roll-up and actions); at the top, the whole scope at a glance -->
      @if (context; as cx) {
        <div class="ctx" [class.client]="cx.kind === 'client'" [class.site]="cx.kind === 'site'" data-part="context">
          @if (!fixed) {
          <div class="ctx__head">
            <mat-icon class="ctx__icon">{{ cx.kind === 'client' ? 'business' : 'place' }}</mat-icon>
            <div class="ctx__names"><h2>{{ cx.title }}</h2><span>{{ cx.sub }}</span></div>
            <div class="ctx__actions">
              @if (cx.page) { <a mat-stroked-button [routerLink]="cx.page" data-act="open-page"><mat-icon>open_in_new</mat-icon> Open {{ cx.word.toLowerCase() }} page</a> }
              @if (org.canEdit && cx.kind === 'client' && cx.id !== '-') {
                <button mat-stroked-button (click)="newSite(cx.id)" data-act="new-site"><mat-icon>add</mat-icon> New {{ org.label('site').toLowerCase() }}</button>
                @if (org.canEditSettings) { <button mat-stroked-button (click)="inviteClient(cx.id)" data-act="invite-client"><mat-icon>person_add</mat-icon> Invite {{ org.label('client').toLowerCase() }} user</button> }
              }
              @if (org.canEdit && cx.kind === 'site') {
                <button mat-flat-button color="primary" (click)="newAsset(cx.id)" data-act="new-asset"><mat-icon>add</mat-icon> New {{ assetWord.toLowerCase() }}</button>
              }
            </div>
          </div>
          }
      <div class="ho__summary in" data-part="scope-summary">
        <div class="bar big" [attr.aria-label]="barLabel(scopeRollup)">
          @for (k of barOrder; track k) { @if (scopeRollup.byCondition[k]) {
            <i [style.flex]="scopeRollup.byCondition[k]" [style.background]="cond(k).colour" [title]="scopeRollup.byCondition[k] + ' ' + cond(k).label"></i> } }
        </div>
        <div class="legend">
          <b>{{ scopeRollup.assets }} {{ (scopeRollup.assets === 1 ? assetWord : assetsWord).toLowerCase() }}</b>
          @for (k of barOrder; track k) { @if (scopeRollup.byCondition[k]) {
            <span class="lg"><i [style.background]="cond(k).colour"></i>{{ scopeRollup.byCondition[k] }} {{ cond(k).label.toLowerCase() }}</span> } }
          @if (scopeRollup.overdue) { <span class="lg late"><mat-icon>schedule</mat-icon>{{ scopeRollup.overdue }} overdue</span> }
          @if (scopeRollup.dueSoon) { <span class="lg soon"><mat-icon>event</mat-icon>{{ scopeRollup.dueSoon }} due within 90 days</span> }
          @if (scopeRollup.worsening) { <span class="lg worse"><mat-icon>trending_up</mat-icon>{{ scopeRollup.worsening }} getting worse</span> }
        </div>
      </div>

        </div>
      } @else {
      <!-- the whole scope at a glance: the same roll-up as each card -->
      <div class="ho__summary" data-part="scope-summary">
        <div class="bar big" [attr.aria-label]="barLabel(scopeRollup)">
          @for (k of barOrder; track k) { @if (scopeRollup.byCondition[k]) {
            <i [style.flex]="scopeRollup.byCondition[k]" [style.background]="cond(k).colour" [title]="scopeRollup.byCondition[k] + ' ' + cond(k).label"></i> } }
        </div>
        <div class="legend">
          <b>{{ scopeRollup.assets }} {{ (scopeRollup.assets === 1 ? assetWord : assetsWord).toLowerCase() }}</b>
          @for (k of barOrder; track k) { @if (scopeRollup.byCondition[k]) {
            <span class="lg"><i [style.background]="cond(k).colour"></i>{{ scopeRollup.byCondition[k] }} {{ cond(k).label.toLowerCase() }}</span> } }
          @if (scopeRollup.overdue) { <span class="lg late"><mat-icon>schedule</mat-icon>{{ scopeRollup.overdue }} overdue</span> }
          @if (scopeRollup.dueSoon) { <span class="lg soon"><mat-icon>event</mat-icon>{{ scopeRollup.dueSoon }} due within 90 days</span> }
          @if (scopeRollup.worsening) { <span class="lg worse"><mat-icon>trending_up</mat-icon>{{ scopeRollup.worsening }} getting worse</span> }
        </div>
      </div>

      }

      <!-- 3: the level named -->
      <h3 class="ho__title" data-part="level-title">{{ levelTitle }}</h3>

      @if (!scopeAssets.length && !groups.length) {
        <p class="ho__none">Nothing matches.{{ filtered ? ' Clear the filters to see everything.' : '' }}</p>
      }

      <div class="ho__stage" [class.down]="slide === 'down'" [class.up]="slide === 'up'" [attr.data-depth]="depth">
      @if (view === 'cards' && (scopeAssets.length || groups.length)) {
        @if (groups.length) {
          <div class="ho__grid" data-part="group-cards">
            @for (g of groups; track g.key) {
              <button type="button" class="gcard" [class.client]="g.kind === 'client'" [class.site]="g.kind === 'site'" [class.empty]="g.empty" (click)="open(g)" [attr.data-group]="g.kind + ':' + g.key" [attr.data-empty]="g.empty ? '' : null"
                [attr.aria-label]="g.title + ', ' + (g.empty ? g.sub : barLabel(g.r))">
                <div class="gcard__head">
                  <mat-icon class="gicon">{{ g.kind === 'client' ? 'business' : 'place' }}</mat-icon>
                  <div class="gcard__names"><b>{{ g.title }}</b><span>{{ g.sub }}</span></div>
                  @if (!g.empty) { <span class="chip" [style.background]="g.r.worst.colour" [style.color]="ink(g.r.worst.colour)">{{ g.r.worst.label }}</span> }
                </div>
                @if (g.empty) {
                  <div class="empty-note"><mat-icon>add_circle_outline</mat-icon>
                    {{ g.kind === 'client' ? 'Open it to add its first ' + org.label('site').toLowerCase() : 'Open it to add its first ' + assetWord.toLowerCase() }}</div>
                } @else {
                <div class="bar"> @for (k of barOrder; track k) { @if (g.r.byCondition[k]) {
                  <i [style.flex]="g.r.byCondition[k]" [style.background]="cond(k).colour"></i> } } </div>
                <div class="counts">
                  @for (k of barOrder; track k) { @if (g.r.byCondition[k]) {
                    <span class="lg"><i [style.background]="cond(k).colour"></i>{{ g.r.byCondition[k] }} {{ cond(k).label.toLowerCase() }}</span> } }
                </div>
                <div class="facts">
                  @if (g.r.overdue) { <span class="late"><mat-icon>schedule</mat-icon>{{ g.r.overdue }} overdue</span> }
                  @if (g.r.worsening) { <span class="worse"><mat-icon>trending_up</mat-icon>{{ g.r.worsening }} getting worse</span> }
                  @if (weatherCount(g); as n) { <span class="worse" data-part="group-weather"><mat-icon>thunderstorm</mat-icon>{{ n }} hit by severe weather</span> }
                  @if (g.r.nextDue) { <span><mat-icon>event</mat-icon>Next due {{ g.r.nextDue }}</span> }
                </div>
                @if (g.r.worstAsset) {
                  <div class="worst"><span class="muted">Needs most attention:</span> {{ g.r.worstAsset.assetName }}</div>
                }
                }
              </button>
            }
          </div>
        } @else {
          @for (k of sections; track k.key) {
            <div class="kind" [attr.data-kind]="k.key">
              <div class="kind__head">
                <mat-icon>{{ k.icon }}</mat-icon><b>{{ k.title }}</b><span class="muted">{{ k.assets.length }}</span>
                <div class="bar small"> @for (c of barOrder; track c) { @if (k.r.byCondition[c]) {
                  <i [style.flex]="k.r.byCondition[c]" [style.background]="cond(c).colour"></i> } } </div>
                @if (k.r.overdue) { <span class="late small"><mat-icon>schedule</mat-icon>{{ k.r.overdue }} overdue</span> }
              </div>
              <div class="ho__grid assets">
                @for (a of k.attention; track a.id) { <ng-container *ngTemplateOutlet="assetCard; context: { $implicit: a }"></ng-container> }
                @if (openHealthy[k.key]) {
                  @for (a of k.healthy; track a.id) { <ng-container *ngTemplateOutlet="assetCard; context: { $implicit: a }"></ng-container> }
                }
              </div>
              @if (k.healthy.length) {
                <button type="button" class="link fold" (click)="openHealthy[k.key] = !openHealthy[k.key]" [attr.data-fold]="k.key">
                  {{ openHealthy[k.key] ? 'Hide' : 'Show' }} {{ k.healthy.length }} {{ k.attention.length ? 'more ' : '' }}in good condition</button>
              }
            </div>
          }
        }
      }

      @if (view === 'map' && (scopeAssets.length || groups.length)) {
        <div class="ho__map" #mapEl data-part="map"></div>
        <div class="maplegend">
          @if (exposureReady) {
            <span class="colourby" role="group" aria-label="Colour by">
              <button type="button" [class.on]="mapColour === 'condition'" (click)="setMapColour('condition')" data-colour="condition">Condition</button>
              <button type="button" [class.on]="mapColour === 'exposure'" (click)="setMapColour('exposure')" data-colour="exposure"
                      title="What each asset went through in the last 12 months, against your other placed assets">Exposure</button>
            </span>
          }
          @if (mapColour === 'exposure' && exposureReady) {
            @for (b of bandKeys; track b) { <span class="lg"><i [style.background]="bands[b].colour"></i>{{ bands[b].label }}</span> }
            <span class="muted">Each pin by its harshest asset over the last 12 months, against your other placed {{ org.label('asset', true).toLowerCase() }}.</span>
            @if (exposure?.tier === 'enterprise') { <a routerLink="/dashboard/weather-and-wear" class="wwlink" data-act="weather-and-wear">Weather and wear: what your defects go with</a> }
          } @else {
            @for (k of barOrder; track k) { <span class="lg"><i [style.background]="cond(k).colour"></i>{{ cond(k).label }}</span> }
            <span class="muted">Each pin is coloured by the worst condition under it; open it for its summary.</span>
          }
        </div>
        <!-- the exposure ranking (Professional): a teaser where it would be, shown only when this edition lacks it -->
        @if (!exposureReady) { <dd-upsell feature="weather-exposure"></dd-upsell> }
        @if (unplaced.length) {
          <p class="unplaced" data-part="unplaced"><b>Not on the map</b> (no place given yet): @for (u of unplaced; track u.key; let last = $last) {
            <a (click)="u.drill ? go(u.drill) : null" [routerLink]="u.drill ? null : u.page">{{ u.title }}</a>{{ last ? '' : ', ' }} }</p>
        }
      }

      @if (view === 'list' && scopeAssets.length) {
        <app-portfolio [assets]="scopeAssets" [projects]="projects" [groupBy]="listGroupBy" [showFilters]="false" [presetId]="presetId" [exposure]="exposureReady ? exposure : null"
                       [mainAfter]="mainAfter" [sideAfter]="sideAfter"></app-portfolio>
      } @else if (mainAfter || sideAfter) {
        <!-- the same two columns as the list's, so Home lines up in every view -->
        <div class="ho__lower" [class.one]="!mainAfter || !sideAfter">
          @if (mainAfter) { <div class="ho__lower-main"><ng-container [ngTemplateOutlet]="mainAfter"></ng-container></div> }
          @if (sideAfter) { <div class="ho__lower-side"><ng-container [ngTemplateOutlet]="sideAfter"></ng-container></div> }
        </div>
      }
      </div>
    </section>

    <ng-template #assetCard let-a>
      <a class="acard" [routerLink]="['/dashboard/assets', a.id]" [attr.data-asset]="a.id" [attr.aria-label]="a.assetName + ', ' + cond(conditionKey(a)).label">
        <div class="acard__head">
          <b>{{ a.assetName }}</b>
          <span class="chip" [style.background]="cond(conditionKey(a)).colour" [style.color]="ink(cond(conditionKey(a)).colour)">{{ cond(conditionKey(a)).label }}</span>
        </div>
        <span class="muted small">{{ org.assetWord(a) }}{{ showSiteOnAsset && siteName(a) ? ' · ' + siteName(a) : '' }}</span>
        <div class="acard__facts">
          <span>{{ findings(a) ? findings(a) + ' ' + findingWord(findings(a)) : 'No open ' + findingWord(2) }}</span>
          @if (a.summary?.lastInspectionDate) { <span class="muted">Last {{ a.summary.lastInspectionDate }}</span> }
          @if (due(a); as d) { <span [class.late]="overdue(a)" [class.soon]="!overdue(a) && soon(a)">{{ d }}</span> }
          @if (worseningIds.has(a.id)) { <span class="worse"><mat-icon>trending_up</mat-icon>Getting worse</span> }
          @if (weatherIds.has(a.id)) { <span class="worse" data-part="weather-hit" title="Hit by severe weather since its last inspection"><mat-icon>thunderstorm</mat-icon>Severe weather</span> }
        </div>
      </a>
    </ng-template>
  `,
  styles: [`
    .ho { display: flex; flex-direction: column; gap: 12px; }
    .ho__lower { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 20px; align-items: start; margin-top: 8px; }
    .ho__lower.one { grid-template-columns: minmax(0, 1fr); }
    .ho__lower-main, .ho__lower-side { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
    @media (max-width: 1200px) { .ho__lower { grid-template-columns: minmax(0, 1fr); } }
    .ho__bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .spacer { flex: 1; }
    .back { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--dd-line); background: var(--dd-surface); color: var(--dd-ink); border-radius: 18px;
            padding: 5px 14px 5px 10px; font: inherit; font-size: 0.88rem; cursor: pointer; }
    .back:hover, .back:focus-visible { border-color: var(--dd-primary); color: var(--dd-primary); outline: none; }
    .back mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .levels { display: flex; align-items: center; gap: 2px; list-style: none; margin: 0; padding: 0; font-size: 0.84rem; }
    .levels li { display: flex; align-items: center; }
    .levels li span, .levels li a { display: inline-block; padding: 4px 12px; border-radius: 14px; color: var(--dd-ink-3); }
    .levels li.done a { color: var(--dd-primary); cursor: pointer; } .levels li.done a:hover { background: var(--dd-primary-soft); }
    .levels li.on span { background: var(--dd-primary); color: #fff; font-weight: 600; }
    .levels li.sep mat-icon { font-size: 16px; width: 16px; height: 16px; color: var(--dd-ink-3); }
    .ctx { border: 1px solid var(--dd-line); border-left: 6px solid var(--dd-primary); border-radius: 10px; padding: 16px 18px; display: flex; flex-direction: column; gap: 12px;
           background: linear-gradient(90deg, var(--dd-primary-soft), var(--dd-surface) 60%); }
    .ctx.site { border-left-color: #128a8a; background: linear-gradient(90deg, rgba(18,138,138,.10), var(--dd-surface) 60%); }
    .ctx__head { display: flex; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .ctx__icon { font-size: 34px; width: 34px; height: 34px; color: var(--dd-primary); }
    .ctx.site .ctx__icon { color: #128a8a; }
    .ctx__names { flex: 1; min-width: 200px; } .ctx__names h2 { margin: 0; font-size: 1.35rem; } .ctx__names span { font-size: 0.86rem; color: var(--dd-ink-2); }
    .ctx__actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .ho__summary.in { background: transparent; border: 0; padding: 0; }
    .ho__title { margin: 4px 0 0; font-size: 1.02rem; font-weight: 600; color: var(--dd-ink); }
    .gcard.client { border-left: 4px solid var(--dd-primary); }
    .gcard.site { border-left: 4px solid #128a8a; } .gcard.site .gicon { color: #128a8a; }
    .gcard.site:hover, .gcard.site:focus-visible { border-left-color: #128a8a; }
    .ho__stage.down .gcard, .ho__stage.down .kind, .ho__stage.down .ho__map { animation: dd-in-right .22s ease-out; }
    .ho__stage.up .gcard, .ho__stage.up .kind, .ho__stage.up .ho__map { animation: dd-in-left .22s ease-out; }
    @keyframes dd-in-right { from { opacity: 0; transform: translateX(28px); } to { opacity: 1; transform: none; } }
    @keyframes dd-in-left { from { opacity: 0; transform: translateX(-28px); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .ho__stage.down *, .ho__stage.up * { animation: none !important; } }
    .ho__crumbs { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin-right: auto; font-size: 1.02rem; }
    .crumb { color: var(--dd-ink); } a.crumb { color: var(--dd-primary); cursor: pointer; } a.crumb:hover { text-decoration: underline; }
    .sep { font-size: 18px; width: 18px; height: 18px; color: var(--dd-ink-3); }
    .open-page { font-size: 0.82rem; }
    .ho__views { display: inline-flex; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm, 6px); overflow: hidden; }
    .ho__views button { display: inline-flex; align-items: center; gap: 4px; padding: 6px 12px; border: 0; background: var(--dd-surface); color: var(--dd-ink-2); cursor: pointer; font: inherit; font-size: 0.86rem; }
    .ho__views button + button { border-left: 1px solid var(--dd-line); }
    .ho__views button.on { background: var(--dd-primary); color: #fff; }
    .ho__views mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .ho__filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .ho__filters select, .search { height: 36px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm, 6px); background: var(--dd-surface); color: var(--dd-ink); font: inherit; font-size: 0.86rem; padding: 0 8px; }
    .search { display: inline-flex; align-items: center; gap: 6px; flex: 1 1 260px; max-width: 420px; }
    .search input { border: 0; outline: 0; background: transparent; color: inherit; font: inherit; flex: 1; }
    .search mat-icon { color: var(--dd-ink-3); font-size: 20px; width: 20px; height: 20px; }
    .check { display: inline-flex; align-items: center; gap: 6px; font-size: 0.86rem; color: var(--dd-ink); }
    .link { background: none; border: 0; color: var(--dd-primary); cursor: pointer; font: inherit; font-size: 0.86rem; padding: 0; }
    .ho__summary { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; }
    .bar { display: flex; gap: 2px; height: 10px; border-radius: 5px; overflow: hidden; background: var(--dd-line); }
    .bar.big { height: 14px; border-radius: 7px; } .bar.small { width: 120px; height: 8px; }
    .bar i { display: block; min-width: 4px; }
    .wwlink { color: var(--dd-primary); font-weight: 600; }
    .legend, .counts, .facts, .maplegend { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; font-size: 0.82rem; color: var(--dd-ink-2); }
    .legend b { color: var(--dd-ink); font-size: 0.9rem; margin-right: 4px; }
    .lg { display: inline-flex; align-items: center; gap: 5px; } .lg i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
    .lg mat-icon, .facts mat-icon, .acard__facts mat-icon, .late mat-icon, .worse mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .facts span { display: inline-flex; align-items: center; gap: 4px; }
    .late { color: var(--dd-critical, #d03b3b); font-weight: 600; } .soon { color: var(--dd-watch, #b26a00); } .worse { color: #b9472b; font-weight: 600; }
    .colourby { display: inline-flex; border: 1px solid var(--dd-line); border-radius: 6px; overflow: hidden; margin-right: 6px; }
    .colourby button { border: 0; background: var(--dd-surface); padding: 2px 10px; font: inherit; font-size: .76rem; color: var(--dd-ink-2); cursor: pointer; }
    .colourby button + button { border-left: 1px solid var(--dd-line); } .colourby button.on { background: var(--dd-primary); color: #fff; }
    .late, .soon, .worse { display: inline-flex; align-items: center; gap: 4px; }
    .muted { color: var(--dd-ink-3); } .small { font-size: 0.78rem; }
    .ho__none { color: var(--dd-ink-2); font-size: 0.9rem; margin: 8px 2px; }
    .ho__grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); }
    .ho__grid.assets { grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); }
    .gcard { text-align: left; font: inherit; color: inherit; cursor: pointer; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 10px;
             padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; transition: border-color .15s, box-shadow .15s; }
    .gcard:hover, .gcard:focus-visible { border-color: var(--dd-primary); box-shadow: 0 2px 10px rgba(0,0,0,.06); outline: none; }
    .gcard > * { width: 100%; box-sizing: border-box; }
    .gcard__head { display: flex; align-items: flex-start; gap: 10px; }
    .gicon { color: var(--dd-primary); margin-top: 2px; }
    .gcard__names { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .gcard__names b { font-size: 1rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .gcard__names span { font-size: 0.8rem; color: var(--dd-ink-2); }
    .chip { display: inline-block; padding: 2px 9px; border-radius: 10px; font-size: 0.72rem; font-weight: 600; white-space: nowrap; }
    .gcard.empty { border-style: dashed; }
    .empty-note { display: flex; align-items: center; gap: 6px; font-size: 0.85rem; color: var(--dd-primary); }
    .empty-note mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .worst { font-size: 0.82rem; color: var(--dd-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border-top: 1px solid var(--dd-line); padding-top: 8px; }
    .kind { display: flex; flex-direction: column; gap: 8px; margin-top: 4px; }
    .kind__head { display: flex; align-items: center; gap: 8px; font-size: 0.95rem; }
    .kind__head mat-icon { color: var(--dd-primary); }
    .acard { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 8px; color: var(--dd-ink); text-decoration: none; }
    .acard:hover, .acard:focus-visible { border-color: var(--dd-primary); text-decoration: none; color: var(--dd-ink); outline: none; }
    .acard__head { display: flex; align-items: flex-start; gap: 8px; } .acard__head b { flex: 1; min-width: 0; font-weight: 600; font-size: 0.92rem; }
    .acard__facts { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 0.8rem; }
    .fold { align-self: flex-start; }
    .ho__map { height: 520px; border: 1px solid var(--dd-line); border-radius: 10px; overflow: hidden; z-index: 0; }
    .unplaced { font-size: 0.84rem; color: var(--dd-ink-2); margin: 0; } .unplaced a { color: var(--dd-primary); cursor: pointer; }
    :host ::ng-deep .ho-pop { font: 13px/1.4 inherit; min-width: 220px; }
    :host ::ng-deep .ho-pop b { display: block; font-size: 14px; margin-bottom: 4px; }
    :host ::ng-deep .ho-pop .pbar { display: flex; gap: 2px; height: 8px; border-radius: 4px; overflow: hidden; margin: 6px 0; }
    :host ::ng-deep .ho-pop .pbar i { display: block; min-width: 3px; }
    :host ::ng-deep .ho-pop a { color: #6a3fd0; cursor: pointer; font-weight: 600; }
    @media (max-width: 700px) { .ho__grid, .ho__grid.assets { grid-template-columns: 1fr; } .ho__map { height: 380px; } }
  `],
})
export class HomeOverviewComponent implements OnInit, OnChanges, OnDestroy, AfterViewChecked {
  @Input() assets: any[] = [];
  /** A client's or site's own page: the overview fixed to it (empty: Home, its level in the address). */
  @Input() fixedClient = '';
  @Input() fixedSite = '';
  /** The list's columns for a kind of site (a site's page). */
  @Input() presetId: string | null = null;
  get fixed(): boolean { return !!(this.fixedClient || this.fixedSite); }
  /** Home's Your work (under the main column) and Recent activity (under the side one), in every view. */
  @Input() mainAfter: TemplateRef<any> | null = null;
  @Input() sideAfter: TemplateRef<any> | null = null;
  @Input() projects: any[] = [];
  /** Assets with an open "getting worse" alert (the AI plan F2). */
  @Input() worseningIds: Set<string> = new Set();
  /** Assets hit by severe weather since their last inspection (open after-event alerts). */
  @Input() weatherIds: Set<string> = new Set();
  /** Which assets live hardest (functions/src/environment/fleet.ts): the list's column, the map's other colouring. */
  exposure: any = null;
  private exposureFor = '';
  mapColour: 'condition' | 'exposure' = 'condition';
  readonly bands = EXPOSURE_BANDS;
  readonly bandKeys = ['harsh', 'above', 'average', 'mild'];
  get exposureReady(): boolean { return !!this.exposure && Object.values(this.exposure.assets || {}).some((r: any) => r.band); }
  private loadExposure(): void {
    const orgId = this.org.organisation?.id;
    if (!orgId || orgId === this.exposureFor) { return; }
    this.exposureFor = orgId;
    this.backend.platformApi.environment.fleetExposure(orgId)
      .then(r => { this.exposure = r?.tier === 'community' ? null : r; if (this.view === 'map') { this.drawMap?.(); } this.cd.markForCheck(); })
      .catch(() => { this.exposure = null; });
  }
  setMapColour(c: 'condition' | 'exposure'): void { this.mapColour = c; this.drawMap?.(); this.cd.markForCheck(); }
  /** The harshest band among some assets (a pin's). */
  private harshest(ids: string[]): string | null {
    const ranks = ids.map(id => this.exposure?.assets?.[id]?.band).filter(Boolean) as string[];
    return ranks.sort((a, b) => EXPOSURE_BANDS[b].rank - EXPOSURE_BANDS[a].rank)[0] || null;
  }
  @ViewChild('mapEl') mapEl: ElementRef<HTMLDivElement>;

  readonly barOrder = BAR_ORDER;
  readonly views: { key: View, label: string, icon: string }[] = [
    { key: 'cards', label: 'Cards', icon: 'grid_view' }, { key: 'map', label: 'Map', icon: 'map' }, { key: 'list', label: 'List', icon: 'view_list' }];
  view: View = 'cards';
  clientId = '';
  siteId = '';
  q = ''; fClient = ''; fSite = ''; fKind = ''; fCondition = ''; fOverdue = false;
  openHealthy: Record<string, boolean> = {};

  scopeAssets: any[] = [];
  scopeRollup: Rollup = rollup([]);
  groups: GroupCard[] = [];
  sections: KindSection[] = [];
  crumbs: { title: string, drill: Record<string, string> }[] = [];
  /** Inside a client or site: its banner (1). */
  context: { kind: 'client' | 'site', id: string, title: string, sub: string, word: string, page: any[] | null } | null = null;
  /** The levels (2): Clients › Sites › Assets (or Sites › Assets), and which one is shown. */
  levels: { key: string, label: string }[] = [];
  levelIndex = 0;
  backDrill: Record<string, string> = {};
  backLabel = '';
  /** The heading naming the level (3). */
  levelTitle = '';
  /** Which way the cards slide in (5): down a level, up, or not at all. */
  slide: 'down' | 'up' | '' = '';
  depth = 0;
  private lastDepth: number | null = null;
  scopePage: any[] | null = null;
  unplaced: { key: string, title: string, drill: Record<string, string> | null, page: any[] | null }[] = [];
  clientOptions: { id: string, name: string }[] = [];
  siteOptions: { id: string, name: string }[] = [];
  kindOptions: { id: string, name: string }[] = [];

  private map: any = null;
  private mapLayer: any = null;
  private mapDirty = false;
  private destroy$ = new Subject<void>();

  constructor(public org: OrgContextService, private ui: UiService, private route: ActivatedRoute, private router: Router, private cd: ChangeDetectorRef,
              private dialog: MatDialog, private backend: BackendService, private toastr: ToastrService) {
    this.view = this.storedView();
  }

  /** The view remembered on this device, else Cards. */
  private storedView(): View {
    try { const v = localStorage.getItem(VIEW_KEY) as View; if (v === 'map' || v === 'list' || v === 'cards') { return v; } } catch { /* default */ }
    return 'cards';
  }

  ngOnInit(): void {
    if (this.fixed) { this.loadSignals(); }
    this.route.queryParamMap.pipe(takeUntil(this.destroy$)).subscribe(p => {
      this.clientId = this.fixed ? this.fixedClient : p.get('client') || '';
      this.siteId = this.fixed ? this.fixedSite : p.get('site') || '';
      // the address's view, else the one remembered (Cards leaves ?view= out of the address)
      const v = p.get('view') as View;
      this.view = v === 'cards' || v === 'map' || v === 'list' ? v : this.storedView();
      this.refresh();
    });
  }
  ngOnChanges(): void {
    if (this.fixed) { this.clientId = this.fixedClient; this.siteId = this.fixedSite; }
    this.loadExposure(); this.refresh();
  }
  /** On a client's or site's page: the "getting worse" and severe-weather marks Home passes in, loaded here. */
  private loadSignals(): void {
    const orgId = this.org.organisation?.id;
    if (!orgId) { return; }
    this.backend.platformApi.ai.orgAlerts(orgId, 'open').then(r => { this.worseningIds = new Set((r.alerts || []).map((a: any) => a.assetId).filter(Boolean)); this.refresh(); }).catch(() => null);
    this.backend.platformApi.environment.eventAlerts(orgId).then(r => { this.weatherIds = new Set((r.alerts || []).filter((a: any) => a.status === 'open' && !a.forecast).map((a: any) => a.assetId)); this.refresh(); }).catch(() => null);
  }
  weatherCount(g: GroupCard): number { return (g.assets || []).filter((a: any) => this.weatherIds.has(a.id)).length; }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); this.map?.remove(); }
  ngAfterViewChecked(): void { if (this.mapDirty && this.view === 'map' && this.mapEl) { this.mapDirty = false; setTimeout(() => this.drawMap()); } }

  // ---------- words and small helpers for the template
  get top(): 'client' | 'site' | 'asset' { return this.org.startLevel as any; }
  get topWord(): string { return this.org.label(this.top, true); }
  get assetWord(): string { return this.org.label('asset'); }
  get assetsWord(): string { return this.org.label('asset', true); }
  get searchWords(): string {
    // what can be found here: inside a site only its assets, inside a client its sites and assets
    const w = [this.top === 'client' && !this.clientId && !this.siteId ? this.org.label('client', true) : '', this.top !== 'asset' && !this.siteId ? this.org.label('site', true) : '', this.assetsWord].filter(Boolean);
    return w.join(', ').toLowerCase();
  }
  get filtered(): boolean { return !!(this.q || this.fClient || this.fSite || this.fKind || this.fCondition || this.fOverdue); }
  get showSiteOnAsset(): boolean { return !this.siteId; }
  get listGroupBy(): 'site' | 'client' | 'none' { return this.siteId ? 'none' : this.top === 'client' && !this.clientId ? 'client' : this.top === 'asset' ? 'none' : 'site'; }
  cond(k: ConditionKey) { return CONDITIONS[k]; }
  conditionKey(a: any): ConditionKey { return conditionOf(a).key; }
  ink(c: string): string { return inkOn(c); }
  findings(a: any): number { return findingsOf(a); }
  findingWord(n: number): string { const t = this.org.terms.finding; return (n === 1 ? t.singular : t.plural).toLowerCase(); }
  due(a: any): string { return dueText(dueDaysOf(a), a?.summary?.nextDue); }
  overdue(a: any): boolean { return isOverdue(a); }
  soon(a: any): boolean { const d = dueDaysOf(a); return d !== null && d <= 90; }
  siteName(a: any): string { return this.org.siteOf(a)?.name || ''; }
  barLabel(r: Rollup): string {
    return BAR_ORDER.filter(k => r.byCondition[k]).map(k => `${r.byCondition[k]} ${CONDITIONS[k].label.toLowerCase()}`).join(', ') + (r.overdue ? `, ${r.overdue} overdue` : '');
  }

  setView(v: View): void {
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* fine */ }
    // shown at once: the address may not change (Cards with no ?view= there already), so it can't be left to it
    this.view = v;
    this.refresh();
    this.go({ ...this.drillNow(), view: v === 'cards' ? '' : v });
  }
  private drillNow(): Record<string, string> { return { ...(this.clientId ? { client: this.clientId } : {}), ...(this.siteId ? { site: this.siteId } : {}) }; }
  go(drill: Record<string, string>): void {
    const view = 'view' in drill ? drill['view'] : (this.view === 'cards' ? '' : this.view);
    const params: any = { client: drill['client'] || null, site: drill['site'] || null, view: view || null };
    if (this.fixed) {
      // a client's or site's page: this page stays for its own scope; a site or client opens its page; above it, Home
      const site = drill['site'] || '', client = drill['client'] || '';
      const here = this.fixedSite ? site === this.fixedSite : (!site && client === this.fixedClient);
      if (here) { this.router.navigate([], { relativeTo: this.route, queryParams: { view: view || null } }); }
      else if (site && site !== '-') { this.router.navigate(['/dashboard/sites', site], { queryParams: { view: view || null } }); }
      else if (client && client !== '-' && !site) { this.router.navigate(['/dashboard/clients', client], { queryParams: { view: view || null } }); }
      else { this.router.navigate(['/dashboard'], { queryParams: params }); }
      return;
    }
    this.router.navigate([], { relativeTo: this.route, queryParams: params });
  }
  /** A level above the one shown, chosen in the levels (2). */
  goLevel(i: number): void {
    if (i === 0) { this.go({}); } else if (i === 1 && this.top === 'client' && this.clientId) { this.go({ client: this.clientId }); }
  }
  newSite(clientId: string): void { this.router.navigate(['/dashboard/sites/new'], { queryParams: { clientId } }); }
  newAsset(siteId: string): void {
    const site = this.ui.allSites.find(x => x.id === siteId);
    startNewAsset(this.router, this.backend, { siteId: siteId === '-' ? undefined : siteId, companyId: site?.clientId || (this.clientId && this.clientId !== '-' ? this.clientId : undefined) });
  }
  /** Home's own New site / New asset buttons: for the client or site drilled into, as the banner's are (issue #2). */
  newSiteHere(): void { this.router.navigate(['/dashboard/sites/new'], { queryParams: this.clientId && this.clientId !== '-' ? { clientId: this.clientId } : {} }); }
  newAssetHere(): void {
    if (this.siteId && this.siteId !== '-') { this.newAsset(this.siteId); return; }
    startNewAsset(this.router, this.backend, this.clientId && this.clientId !== '-' ? { companyId: this.clientId } : {});
  }
  /** Give someone at this client read access to its sites, assets and inspections (as the client's page does). */
  inviteClient(clientId: string): void {
    this.dialog.open(InviteDialogComponent, { width: '480px', data: { role: 'client', clientIds: [clientId] } }).afterClosed()
      .subscribe(sent => sent && this.toastr.success('', 'Invitation sent'));
  }

  /** A card opened: a level down on this page, or (nothing under it yet) its own page, to add the first site or asset. */
  open(g: GroupCard): void {
    if (g.empty && g.page) { this.router.navigate(g.page); } else { this.go(g.drill); }
  }
  clear(): void { this.q = this.fClient = this.fSite = this.fKind = this.fCondition = ''; this.fOverdue = false; this.refresh(); }

  // ---------- what is shown
  private matches(a: any): boolean {
    if (this.fClient && (this.org.clientIdOf(a) || '-') !== this.fClient) { return false; }
    if (this.fSite && (a.siteId || '-') !== this.fSite) { return false; }
    if (this.fKind && this.org.classOf(a).id !== this.fKind) { return false; }
    if (this.fCondition && conditionOf(a).key !== this.fCondition) { return false; }
    if (this.fOverdue && !isOverdue(a)) { return false; }
    const q = this.q.trim().toLowerCase();
    if (q) {
      const words = [a.assetName, this.org.siteOf(a)?.name, this.org.clientOf(a)?.companyName, this.org.assetWord(a)].map(x => String(x || '').toLowerCase());
      if (!words.some(w => w.includes(q))) { return false; }
    }
    return true;
  }

  refresh(): void {
    const all = (this.assets || []).filter(a => !a.deleted);
    // the level the address points at
    let inScope = all;
    if (this.clientId) { inScope = inScope.filter(a => (this.org.clientIdOf(a) || '-') === this.clientId); }
    if (this.siteId) { inScope = inScope.filter(a => (a.siteId || '-') === this.siteId); }
    this.options(inScope);
    this.scopeAssets = inScope.filter(a => this.matches(a));
    this.scopeRollup = rollup(this.scopeAssets, this.worseningIds);

    const client = this.clientId ? this.ui.allCompanies.find(c => c.id === this.clientId) : null;
    const site = this.siteId ? this.ui.allSites.find(s => s.id === this.siteId) : null;
    this.crumbs = [];
    if (this.clientId) { this.crumbs.push({ title: client?.companyName || `No ${this.org.label('client').toLowerCase()}`, drill: { client: this.clientId } }); }
    if (this.siteId) { this.crumbs.push({ title: site?.name || `Not in a ${this.org.label('site').toLowerCase()}`, drill: { ...(this.clientId ? { client: this.clientId } : {}), site: this.siteId } }); }
    this.scopePage = site ? ['/dashboard/sites', site.id] : client && !this.siteId ? ['/dashboard/clients', client.id] : null;

    // where we are: the banner, the levels, the way back, the heading, and which way to slide
    const clientWord = this.org.label('client'), siteWord = this.org.label('site');
    this.depth = (this.clientId ? 1 : 0) + (this.siteId ? 1 : 0);
    this.slide = this.lastDepth === null || this.lastDepth === this.depth ? '' : this.depth > this.lastDepth ? 'down' : 'up';
    this.lastDepth = this.depth;
    const plain = inScope.filter(a => !a.deleted);
    if (this.siteId) {
      const kinds = new Set(plain.map(a => this.org.classOf(a).id)).size;
      this.context = { kind: 'site', id: this.siteId, title: this.crumbs[this.crumbs.length - 1].title, word: siteWord, page: site ? ['/dashboard/sites', site.id] : null,
                       sub: [site ? this.org.siteWord(site) : siteWord, site?.location, client ? client.companyName : '', this.plural(plain.length, 'asset'),
                             kinds > 1 ? `${kinds} kinds` : ''].filter(Boolean).join(' · ') };
    } else if (this.clientId) {
      const sites = new Set(plain.map(a => a.siteId || '-'));
      this.org.sitesOfClient(this.clientId).forEach(x => sites.add(x.id));
      this.context = { kind: 'client', id: this.clientId, title: this.crumbs[0].title, word: clientWord, page: client ? ['/dashboard/clients', client.id] : null,
                       sub: [clientWord, this.plural(sites.size, 'site'), this.plural(plain.length, 'asset')].join(' · ') };
    } else {
      this.context = null;
    }
    this.levels = this.top === 'client' ? [{ key: 'client', label: this.org.label('client', true) }, { key: 'site', label: this.org.label('site', true) }, { key: 'asset', label: this.assetsWord }]
      : this.top === 'site' ? [{ key: 'site', label: this.org.label('site', true) }, { key: 'asset', label: this.assetsWord }] : [];
    this.levelIndex = this.top === 'client' ? this.depth : this.siteId ? 1 : 0;
    this.backDrill = this.siteId && this.clientId ? { client: this.clientId } : {};
    this.backLabel = this.siteId && this.clientId ? `Back to ${this.crumbs[0].title}` : `All ${this.topWord.toLowerCase()}`;

    // cards one level down: clients, then a client's sites, then a site's assets by kind
    const showClients = this.top === 'client' && !this.clientId && !this.siteId;
    const showSites = !showClients && this.top !== 'asset' && !this.siteId;
    this.groups = showClients ? this.clientGroups(this.scopeAssets) : showSites ? this.siteGroups(this.scopeAssets) : [];
    this.sections = this.groups.length ? [] : this.kindSections(this.scopeAssets);
    const n = this.groups.length;
    this.levelTitle = showClients ? `${this.org.label('client', true)} (${n})`
      : showSites ? (this.clientId ? `${this.org.label('site', true)} of ${this.crumbs[0].title} (${n})` : `${this.org.label('site', true)} (${n})`)
      : this.siteId ? `${this.assetsWord} at ${this.crumbs[this.crumbs.length - 1].title} (${this.scopeAssets.length})` : `${this.assetsWord} (${this.scopeAssets.length})`;
    this.mapDirty = true;
    this.cd.markForCheck();
  }

  private options(assets: any[]): void {
    const by = new Map<string, string>();
    if (this.top === 'client' && !this.clientId) {
      assets.forEach(a => by.set(this.org.clientIdOf(a) || '-', this.org.clientOf(a)?.companyName || `No ${this.org.label('client').toLowerCase()}`));
    }
    this.clientOptions = [...by].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    const sites = new Map<string, string>();
    if (this.top !== 'asset' && !this.siteId) {
      assets.forEach(a => sites.set(a.siteId || '-', this.org.siteOf(a)?.name || `Not in a ${this.org.label('site').toLowerCase()}`));
    }
    this.siteOptions = [...sites].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    const kinds = new Map<string, string>();
    assets.forEach(a => { const c = this.org.classOf(a); kinds.set(c.id, c.word.plural); });
    this.kindOptions = [...kinds].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }

  private place(list: any[]): { lat: number | null, lon: number | null } {
    const pts = list.map(x => [num(x?.latitude), num(x?.longitude)]).filter(([la, lo]) => la !== null && lo !== null) as number[][];
    if (!pts.length) { return { lat: null, lon: null }; }
    return { lat: pts.reduce((s, p) => s + p[0], 0) / pts.length, lon: pts.reduce((s, p) => s + p[1], 0) / pts.length };
  }

  private plural(n: number, level: 'site' | 'asset'): string { return `${n} ${this.org.label(level, n !== 1).toLowerCase()}`; }

  private clientGroups(assets: any[]): GroupCard[] {
    const by = new Map<string, any[]>();
    assets.forEach(a => by.set(this.org.clientIdOf(a) || '-', [...(by.get(this.org.clientIdOf(a) || '-') || []), a]));
    // clients with no assets yet (just made, or only empty sites): shown too, unless a filter is on
    const empty: GroupCard[] = this.filtered ? [] : this.ui.allCompanies.filter(c => !c.deleted && !by.has(c.id)).map(c => {
      const sites = this.org.sitesOfClient(c.id);
      return { key: c.id, kind: 'client', title: c.companyName || this.org.label('client'), empty: true, assets: [], r: rollup([]),
               sub: sites.length ? `${this.plural(sites.length, 'site')} · no ${this.assetsWord.toLowerCase()} yet` : `No ${this.org.label('site', true).toLowerCase()} yet`,
               page: ['/dashboard/clients', c.id], drill: { client: c.id }, ...this.place(sites) } as GroupCard;
    });
    return this.sorted([...empty, ...[...by].map(([id, list]) => {
      const c = this.ui.allCompanies.find(x => x.id === id);
      const sites = new Set(list.map(a => a.siteId || '-')).size;
      const sitesPlaced = this.org.sitesOfClient(id).filter(s => num(s.latitude) !== null);
      const where = this.place(sitesPlaced.length ? sitesPlaced : list);
      return { key: id, kind: 'client', title: c?.companyName || `No ${this.org.label('client').toLowerCase()}`,
               sub: `${this.plural(sites, 'site')} · ${this.plural(list.length, 'asset')}`, page: c ? ['/dashboard/clients', c.id] : null,
               drill: { client: id }, assets: list, r: rollup(list, this.worseningIds), ...where } as GroupCard;
    })]);
  }

  private siteGroups(assets: any[]): GroupCard[] {
    const by = new Map<string, any[]>();
    assets.forEach(a => by.set(a.siteId || '-', [...(by.get(a.siteId || '-') || []), a]));
    // sites with no assets yet (of the client open, or all): shown too, unless a filter is on
    const pool = this.clientId ? (this.clientId === '-' ? this.ui.allSites.filter(x => !x.clientId) : this.org.sitesOfClient(this.clientId)) : this.ui.allSites;
    const empty: GroupCard[] = this.filtered ? [] : pool.filter(x => !x.deleted && !by.has(x.id)).map(x => ({
      key: x.id, kind: 'site', title: x.name || this.org.label('site'), empty: true, assets: [], r: rollup([]),
      sub: [x.location, `No ${this.assetsWord.toLowerCase()} yet`].filter(Boolean).join(' · '), page: ['/dashboard/sites', x.id],
      drill: { ...(this.clientId ? { client: this.clientId } : {}), site: x.id }, lat: num(x.latitude), lon: num(x.longitude) } as GroupCard));
    return this.sorted([...empty, ...[...by].map(([id, list]) => {
      const s = this.ui.allSites.find(x => x.id === id);
      const kinds = new Set(list.map(a => this.org.classOf(a).id)).size;
      const where = num(s?.latitude) !== null && num(s?.longitude) !== null ? { lat: num(s.latitude), lon: num(s.longitude) } : this.place(list);
      const sub = [s?.location, this.plural(list.length, 'asset'), kinds > 1 ? `${kinds} kinds` : this.org.assetWord(list[0], list.length !== 1).toLowerCase()]
        .filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i);
      return { key: id, kind: 'site', title: s?.name || `Not in a ${this.org.label('site').toLowerCase()}`, sub: sub.slice(0, 2).join(' · '),
               page: s ? ['/dashboard/sites', s.id] : null, drill: { ...(this.clientId ? { client: this.clientId } : {}), site: id },
               assets: list, r: rollup(list, this.worseningIds), ...where } as GroupCard;
    })]);
  }

  /** Worst first (then most needing attention), those without a client or site after, empty ones last. */
  private sorted(g: GroupCard[]): GroupCard[] {
    return g.sort((a, b) => Number(!!a.empty) - Number(!!b.empty) || (a.key === '-' ? 1 : 0) - (b.key === '-' ? 1 : 0) || b.r.worst.rank - a.r.worst.rank
      || b.r.overdue - a.r.overdue || b.r.findings - a.r.findings || a.title.localeCompare(b.title));
  }

  private kindSections(assets: any[]): KindSection[] {
    const by = new Map<string, any[]>();
    assets.forEach(a => { const c = this.org.classOf(a); by.set(c.id, [...(by.get(c.id) || []), a]); });
    return [...by].map(([id, list]) => {
      const c = this.org.classOf(list[0]);
      const sorted = [...list].sort(attentionOrder);
      // healthy: inspected with no findings, not overdue, not getting worse; folded when there is anything else
      const healthy = sorted.filter(a => conditionOf(a).key === 'none' && !isOverdue(a) && !this.worseningIds.has(a.id));
      const attention = sorted.filter(a => !healthy.includes(a));
      const fold = attention.length > 0 && healthy.length > 0;
      return { key: id, title: c.word.plural, icon: c.icon || 'category', assets: list, attention: fold ? attention : sorted, healthy: fold ? healthy : [],
               r: rollup(list, this.worseningIds) };
    }).sort((a, b) => b.r.worst.rank - a.r.worst.rank || b.assets.length - a.assets.length);
  }

  // ---------- the map
  private drawMap(): void {
    if (!this.mapEl || typeof L === 'undefined') { return; }
    if (!this.map || this.map.getContainer() !== this.mapEl.nativeElement) {
      this.map?.remove();
      this.map = L.map(this.mapEl.nativeElement, { worldCopyJump: true, zoomControl: true });
      if (MAP_TILES) { L.tileLayer(MAP_TILES, { maxZoom: 19, attribution: MAP_ATTRIBUTION }).addTo(this.map); }
    }
    this.mapLayer?.remove();
    this.mapLayer = L.featureGroup().addTo(this.map);
    this.unplaced = [];
    // pins: the cards' clients or sites, or a site's assets
    const pins: { key: string, title: string, sub: string, lat: number | null, lon: number | null, r: Rollup, drill: Record<string, string> | null, page: any[] | null, weather: number, ids: string[] }[] =
      this.groups.length ? this.groups.map(g => ({ key: g.key, title: g.title, sub: g.sub, lat: g.lat, lon: g.lon, r: g.r, drill: g.drill, page: g.page,
                                                   weather: (g.assets || []).filter((a: any) => this.weatherIds.has(a.id)).length, ids: (g.assets || []).map((a: any) => a.id) }))
        : this.scopeAssets.map(a => ({ key: a.id, title: a.assetName, sub: this.org.assetWord(a), lat: num(a.latitude), lon: num(a.longitude),
                                       r: rollup([a], this.worseningIds), drill: null, page: ['/dashboard/assets', a.id], weather: this.weatherIds.has(a.id) ? 1 : 0, ids: [a.id] }));
    for (const p of pins) {
      if (p.lat === null || p.lon === null) { this.unplaced.push({ key: p.key, title: p.title, drill: p.drill, page: p.page }); continue; }
      // hit by severe weather since the last inspection: an amber ring
      const m = L.circleMarker([p.lat, p.lon], { radius: this.groups.length ? 10 + Math.min(10, Math.sqrt(p.r.assets) * 2) : 9, color: p.weather ? '#e08600' : '#ffffff',
                                                weight: p.weather ? 4 : 2, fillOpacity: 0.95,
                                                fillColor: this.mapColour === 'exposure' ? (this.harshest(p.ids) ? EXPOSURE_BANDS[this.harshest(p.ids)!].colour : '#c9ccd1') : p.r.worst.colour, className: p.weather ? 'ho-pin-weather' : '' });
      // as text, never HTML: a name is whatever someone typed (the security review of 2026-11-30, A3)
      m.bindTooltip(Object.assign(document.createElement('span'), { textContent: p.title }), { direction: 'top', offset: [0, -8] });
      m.bindPopup(() => this.popup(p));
      m.addTo(this.mapLayer);
    }
    const b = this.mapLayer.getBounds();
    if (b.isValid()) { this.map.fitBounds(b.pad(0.25), { maxZoom: 15 }); } else { this.map.setView([30, 0], 2); }
    setTimeout(() => this.map?.invalidateSize());
    this.cd.markForCheck();
  }

  private popup(p: { title: string, sub: string, r: Rollup, drill: Record<string, string> | null, page: any[] | null, weather: number, ids: string[] }): HTMLElement {
    const el = document.createElement('div');
    el.className = 'ho-pop';
    const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
    const bar = BAR_ORDER.filter(k => p.r.byCondition[k]).map(k => `<i style="flex:${p.r.byCondition[k]};background:${CONDITIONS[k].colour}"></i>`).join('');
    const counts = BAR_ORDER.filter(k => p.r.byCondition[k]).map(k => `${p.r.byCondition[k]} ${CONDITIONS[k].label.toLowerCase()}`).join(' · ');
    const facts = [p.r.overdue ? `<span style="color:#d03b3b;font-weight:600">${p.r.overdue} overdue</span>` : '',
                   p.r.worsening ? `<span style="color:#b9472b;font-weight:600">${p.r.worsening} getting worse</span>` : '',
                   p.weather ? `<span style="color:#b36b00;font-weight:600" data-part="pin-weather">${p.weather} hit by severe weather</span>` : '',
                   this.harshest(p.ids) ? `<span data-part="pin-exposure">Exposure: ${EXPOSURE_BANDS[this.harshest(p.ids)!].label.toLowerCase()}${p.ids.length > 1 ? ' (harshest)' : ''}</span>` : '',
                   p.r.nextDue ? `Next due ${esc(p.r.nextDue)}` : ''].filter(Boolean).join(' · ');
    el.innerHTML = `<b>${esc(p.title)}</b><div>${esc(p.sub)}</div><div class="pbar">${bar}</div><div>${counts}</div>${facts ? `<div>${facts}</div>` : ''}`
      + (p.r.worstAsset && this.groups.length ? `<div>Needs most attention: ${esc(p.r.worstAsset.assetName)}</div>` : '')
      + `<div style="margin-top:6px"><a data-act="pin-open">Open</a></div>`;
    el.querySelector('[data-act=pin-open]')?.addEventListener('click', () => p.drill ? this.go(p.drill) : this.router.navigate(p.page));
    return el;
  }
}
