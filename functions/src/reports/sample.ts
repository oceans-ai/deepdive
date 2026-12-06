/**
 * Made-up data for previewing a template without an inspection (the reports plan, R1). Every field of the catalogue
 * has a value, so a preview shows the whole template; the logos are drawn here.
 */
import { qrDataUri } from './qr';
import { ReportContext } from './render';

const svgLogo = (label: string, fill: string) => 'data:image/svg+xml;base64,' + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="96" viewBox="0 0 240 96"><rect width="240" height="96" rx="8" fill="${fill}"/>`
  + `<text x="120" y="60" font-family="Liberation Sans, Arial, sans-serif" font-size="30" font-weight="700" fill="#ffffff" text-anchor="middle">${label}</text></svg>`,
).toString('base64');

export function sampleContext(): ReportContext {
  const findings = [
    ['F-001', 'Hotspot', 3, 'Severe', 'open', 'thermal', 'Block A · String 4 · Module 12', 'ΔT 21.4 °C against the reference module.', null, null, 21.4, 68.2],
    ['F-002', 'Cracked glass', 2, 'Moderate', 'open', 'visual', 'Block A · String 7 · Module 3', 'Crack across two cells, lower edge.', 410, 52000, null, null],
    ['F-003', 'Soiling', 1, 'Minor', 'closed', 'visual', 'Block B · String 2', 'Bird droppings on three modules; cleaned on site.', null, 18000, null, null],
    ['F-004', 'Bypass diode', 2, 'Moderate', 'open', 'thermal', 'Block B · String 9 · Module 21', 'One third of the module warmer: a diode short.', null, null, 9.8, 55.1],
    ['F-005', 'Corrosion', 1, 'Minor', 'open', 'visual', 'Inverter station 2', 'Surface rust on the cabinet door hinge.', 120, null, null, null],
  ].map(([ref, cls, severity, severityLabel, status, method, location, note, length, area, deltaT, maxTemp]) => ({
    ref, class: cls, severity, severityLabel, status, review: 'reviewed', method, location, note, length, area, deltaT, maxTemp, found: '2026-06-18',
    _key: ref, change: ({ 'F-001': 'worse', 'F-002': 'new', 'F-003': 'same', 'F-004': 'new', 'F-005': 'better' } as any)[ref as string],
    previousSeverity: ({ 'F-001': 'Moderate', 'F-003': 'Minor', 'F-005': 'Moderate' } as any)[ref as string] || '', previousDate: '2025-06-20' }));
  // made-up pictures (report-media.ts draws sample: paths): each finding outlined on its module row
  const box = (i: number, w: number) => [{ shape: 'rectangle', points: [200 + i * 120, 100 + (i % 6) * 140, 320 + i * 120, 100 + (i % 6) * 140, 320 + i * 120,
    180 + (i % 6) * 140, 200 + i * 120, 180 + (i % 6) * 140].map(v => Math.min(v, w)) }];
  const media: Record<string, any> = {};
  findings.forEach((f: any, i) => {
    const thermal = f.method === 'thermal';
    media[f._key] = {
      own: { path: thermal ? 'sample:thermal' : 'sample:visual', w: 1280, h: thermal ? 1024 : 960, shapes: box(i, 1280), camera: thermal ? 'thermal' : 'wide',
             kind: thermal ? 'thermal' : 'visual' },
      twin: { path: thermal ? 'sample:visual' : 'sample:thermal', w: 1280, h: thermal ? 960 : 1024, shapes: [], camera: thermal ? 'wide' : 'thermal',
              kind: thermal ? 'visual' : 'thermal' },
      others: [{ path: thermal ? 'sample:visual' : 'sample:thermal', w: 1280, h: thermal ? 960 : 1024, shapes: [], camera: thermal ? 'wide' : 'thermal',
                 kind: thermal ? 'visual' : 'thermal' }],
      ...(f.previousSeverity ? {
        previous: { image: { path: 'sample:thermal', w: 1280, h: 1024, shapes: box(i, 1280) }, date: '2025-06-20', name: 'Aerial thermography – June 2025',
                    severityLabel: f.previousSeverity, change: f.change },
        timeline: [{ image: { path: 'sample:thermal', w: 1280, h: 1024, shapes: box(i, 1280) }, date: '2024-06-14', name: 'June 2024', severityLabel: 'Minor' },
                   { image: { path: 'sample:thermal', w: 1280, h: 1024, shapes: box(i, 1280) }, date: '2025-06-20', name: 'June 2025', severityLabel: f.previousSeverity }],
      } : {}),
    };
  });
  return {
    values: {
      'org.name': 'Northwind Inspection Services', 'org.logo': svgLogo('NORTHWIND', '#3b2a6e'),
      'client.name': 'Contoso Renewables', 'client.logo': svgLogo('CONTOSO', '#1f6f5c'), 'client.address': '12 Harbour Road',
      'client.city': 'Aberdeen', 'client.state': 'Scotland', 'client.zip': 'AB11 5XX', 'client.country': 'United Kingdom',
      'client.phone': '+44 1224 000000', 'client.contactName': 'Sam Rivera', 'client.contactEmail': 'sam.rivera@contoso.example',
      'site.name': 'Kilnmoor Solar Park', 'site.type': 'solar', 'site.location': 'Aberdeenshire', 'site.description': 'A 48 MW ground-mounted park.',
      'site.latitude': 57.1, 'site.longitude': -2.2,
      'asset.name': 'Block A inverter field', 'asset.ref': 'KSP-BLK-A', 'asset.number': 'A-01', 'asset.type': 'solar', 'asset.industry': 'Renewable energy',
      'asset.class': 'Solar PV block', 'asset.subClass': 'Fixed tilt', 'asset.location': 'North field', 'asset.country': 'United Kingdom',
      'asset.commissioned': '2021-04-30', 'asset.latitude': 57.102, 'asset.longitude': -2.214, 'asset.contactName': 'Jordan Lee',
      'asset.contactEmail': 'jordan.lee@contoso.example', 'asset.workContact': '+44 1224 000001', 'asset.mobileContact': '+44 7700 900000',
      'asset.department': 'Operations',
      'inspection.name': 'Aerial thermography – June 2026', 'inspection.type': 'aerial thermography', 'inspection.methods': ['thermal', 'visual'],
      'asset.spec.designCode': 'Made-up code 1', 'asset.spec.material': 'Carbon steel (made-up grade)', 'asset.spec.service': 'Wet gas', 'asset.spec.designPressure': 16, 'asset.spec.designTemperature': 120, 'asset.spec.operatingPressure': 11, 'asset.spec.operatingTemperature': 85, 'asset.spec.nominalThickness': 12, 'asset.spec.corrosionAllowance': 3, 'asset.spec.insulation': 'Mineral wool, aluminium cladding', 'asset.spec.orientation': 'Vertical', 'asset.spec.yearBuilt': 1998, 'asset.spec.lineSize': '6 in', 'asset.spec.schedule': '40', 'asset.spec.diameter': 24, 'asset.spec.height': 14.6, 'asset.spec.capacity': 6600,
      'inspection.conditionsCredit': 'Hourly values at the asset\'s weather cell (made-up sample). Weather data by Open-Meteo.com (CC BY 4.0).', 'inspection.thermalValues': 'Thermal (PV): IEA-PVPS T13-10:2018 guidance v1. Source: IEA-PVPS T13-10:2018 (made-up sample line).', 'inspection.thicknessValues': 'Thickness: draft rules (common practice), not yet confirmed against licensed copies of the codes.',
      'inspection.nextDue': '2027-12-16', 'inspection.thicknessRules': 'Next measurement at 50 % of the remaining life, at most 10 years, by the higher of the long- and short-term rate. Draft rules, not yet confirmed by the organisation.', 'inspection.thicknessNext': '2027-12-16', 'inspection.thicknessBelowTmin': 0,
      'inspection.start': '2026-06-16', 'inspection.end': '2026-06-19', 'inspection.dates': ['2026-06-16', '2026-06-19'], 'inspection.profile': 'Solar PV block',
      'inspection.standard': 'informed by IEC TS 62446-3', 'inspection.scope': '<p>Thermal and visual survey of all 1,920 modules in Block A by drone, '
        + 'with close-up visual checks of the modules flagged.</p>',
      'report.title': 'Inspection report', 'report.documentNumber': 'NW-KSP-2026-014', 'report.projectNumber': 'P-2231', 'report.contractNumber': 'C-778',
      'report.revision': '0', 'report.date': '2026-06-26', 'report.author': 'Alex Morgan', 'report.checker': 'Priya Shah', 'report.approver': 'Chris Taylor',
      'report.status': 'Final', 'report.issued': '2026-06-28', 'report.verifyCode': 'SAMPLE-CODE',
      'report.verifyUrl': 'https://reports.example/verify/SAMPLE-CODE', 'report.qr': qrDataUri('https://reports.example/verify/SAMPLE-CODE'),
      'summary.previousInspection': 'Aerial thermography – June 2025', 'summary.previousDate': '2025-06-20', 'summary.newFindings': 2,
      'summary.worseFindings': 1, 'summary.sameFindings': 1, 'summary.betterFindings': 1, 'summary.resolvedFindings': 1,
      'summary.findings': 5, 'summary.openFindings': 4, 'summary.highestSeverity': 'Severe', 'summary.bySeverity': '1 severe, 2 moderate, 2 minor',
      // a made-up daily report (R6)
      'day.number': '7', 'day.date': '2026-06-17', 'day.revision': '0', 'day.projectName': 'Aerial thermography – June 2026',
      'day.projectLocation': 'Kilnmoor Solar Park, Aberdeenshire', 'day.clientName': 'Contoso Renewables',
      'day.description': 'Thermal and visual drone survey of Block A', 'day.workPermit': 'PTW-0412', 'day.workSite': 'Block A, north field',
      'day.location': 'Strings 1–24', 'day.personnelName': 'Alex Morgan', 'day.personnelCompany': 'Northwind Inspection Services',
      'day.personnelPosition': 'Lead inspector', 'day.weather': '<p>Dry, light cloud, 820 W/m² at noon, wind 3 m/s.</p>',
      'day.progress': '<p>Flew strings 1–12 (960 modules); thermal and visual data sets uploaded.</p>',
      'day.next24h': '<p>Strings 13–24; close-up checks of the modules flagged today.</p>', 'day.comments': '<p>Access gate 3 locked until 09:00.</p>',
      'day.safetyIncidents': 'None', 'day.nearMisses': 'None', 'day.safetyNotes': '<p>Toolbox talk on working near inverters.</p>',
      'day.totalHours': 24, 'day.findings': 3, 'day.findingsLink': 'https://app.example/review/sample?day=2026-06-17',
      'day.findingsQr': qrDataUri('https://app.example/review/sample?day=2026-06-17'), 'day.author': 'Alex Morgan', 'day.reviewer': 'Priya Shah',
      'day.reviewed': '2026-06-17', 'day.approver': 'Chris Taylor', 'day.approved': '2026-06-18', 'day.status': 'Approved',
    },
    // a made-up blade map for the blade-map block's preview (a wind turbine's inspection has its own)
    bladeMap: {
      spec: { bladeLength: 53.7, maxChord: 4.06, rootDiameter: 3.09 },
      items: [
        { id: 's1', ref: 'F-001', blade: 'A', distanceFromRoot: 12.4, bladeSide: 'Pressure side', chordPosition: 35, severity: 3, label: 'Crack', source: 'model', spanM: [11.6, 13.5] },
        { id: 's2', ref: 'F-002', blade: 'A', distanceFromRoot: 49.2, bladeSide: 'Leading edge', severity: 2, label: 'Leading edge erosion', source: 'model', spanM: [46.5, 51.8] },
        { id: 's3', ref: 'F-003', blade: 'B', distanceFromRoot: 27.0, bladeSide: 'Suction side', chordPosition: 60, severity: 1, label: 'Dirt', source: 'given' },
        { id: 's4', ref: 'F-004', blade: 'C', distanceFromRoot: 52.1, bladeSide: 'Trailing edge', severity: 2, label: 'Lightning damage', source: 'model' },
      ],
      note: 'Blades 53.7 m, from the turbine\'s model (a made-up example).',
    },
    // and a made-up tower map (the tower-map block's preview)
    towerMap: {
      tower: { height: 92.5, baseDiameter: 4.2, topDiameter: 2.9, flanges: [22.4, 47.1, 71.0], doorBearing: 200 },
      items: [
        { id: 's5', ref: 'F-005', heightM: 8.3, bearing: 215, severity: 2, label: 'Coating damage', source: 'model', spanM: [7.6, 9.1] },
        { id: 's6', ref: 'F-006', heightM: 47.1, bearing: 30, severity: 3, label: 'Flange corrosion', source: 'given' },
        { id: 's7', ref: 'F-007', heightM: 66.0, bearing: null, severity: 1, label: 'Dirt', source: 'given' },
      ],
      note: 'Tower 92.5 m, from the turbine\'s model (a made-up example).',
    },
    // a made-up monopile (the subsea-map block's preview)
    subseaMap: {
      foundation: 'monopile',
      substructure: { interface: 18, tpBottom: -6, seabed: -28, diameter: 7, datum: 'LAT', boatLanding: 180, jTubes: [{ name: 'J1', bearing: 60 }, { name: 'J2', bearing: 300 }], anodes: [-12, -20] },
      items: [
        { id: 's14', ref: 'F-014', elevation: 2.5, bearing: 180, severity: 2, label: 'Boat landing damage' },
        { id: 's15', ref: 'F-015', elevation: -24, bearing: 90, severity: 3, label: 'Scour' },
        { id: 's16', ref: 'F-016', elevation: -8, bearing: null, severity: 1, label: 'Marine growth' },
      ],
      note: 'Elevations in metres to LAT (a made-up example).',
    },
    // a made-up jacket (the jacket-map block's preview)
    jacketMap: {
      jacket: { legs: 4, levels: [{ name: 'L1', elevation: 12 }, { name: 'L2', elevation: -10 }, { name: 'L3', elevation: -30 }, { name: 'L4', elevation: -52 }],
                seabed: -54, datum: 'LAT', topSpacing: 12, bottomSpacing: 20, bracing: 'X' },
      items: [
        { id: 's11', ref: 'F-011', face: 'Row A', x: -2.4, y: -18, member: 'D2a Row A', severity: 2, label: 'Coating breakdown' },
        { id: 's12', ref: 'F-012', face: 'Row 1', x: 8.2, y: -30, member: 'Node B1 L3', severity: 3, label: 'Weld crack' },
        { id: 's13', ref: 'F-013', face: null, x: 0, y: -6, member: null, severity: 1, label: 'Marine growth' },
      ],
      note: 'Elevations in metres to LAT (a made-up example).',
    },
    // and a made-up nacelle map (the nacelle-map block's preview)
    nacelleMap: {
      nacelle: { length: 12.2, width: 3.3, height: 3.3 },
      items: [
        { id: 's8', ref: 'F-008', location: 'Nacelle roof', alongM: 9.1, acrossM: 0.6, upM: 1.65, severity: 2, label: 'Cover crack', source: 'model' },
        { id: 's9', ref: 'F-009', location: 'Spinner', nearBlade: 'B', severity: 1, label: 'Erosion', source: 'model' },
        { id: 's10', ref: 'F-010', location: 'Gearbox', severity: 3, label: 'Oil leak', source: 'given' },
      ],
      note: 'Nacelle to the turbine model\'s sizes (a made-up example).',
    },
    collections: {
      findings,
      team: [
        { name: 'Alex Morgan', email: 'alex.morgan@northwind.example', role: 'Inspector', organisation: 'Northwind Inspection Services' },
        { name: 'Priya Shah', email: 'priya.shah@northwind.example', role: 'Reviewer', organisation: 'Northwind Inspection Services' },
        { name: 'Chris Taylor', email: 'chris.taylor@northwind.example', role: 'Approver', organisation: 'Northwind Inspection Services' },
      ],
      approvals: [
        { role: 'Reviewed', name: 'Priya Shah', organisation: 'Northwind Inspection Services', qualification: 'Thermographer level 2', date: '2026-06-27' },
        { role: 'Approved', name: 'Chris Taylor', organisation: 'Northwind Inspection Services', qualification: 'Chartered engineer', date: '2026-06-28' },
      ],
      distribution: [{ name: 'Sam Rivera', organisation: 'Contoso Renewables', email: 'sam.rivera@contoso.example', copies: '1 (PDF)' }],
      resolved: [{ ref: 'F-007', class: 'Soiling', severity: 1, severityLabel: 'Minor', location: 'Block A · String 2' }],
      history: [
        { name: 'June 2024', date: '2024-06-14', revision: '1', findings: 3, severe: 0, moderate: 1, minor: 2, current: '' },
        { name: 'June 2025', date: '2025-06-20', revision: '1', findings: 4, severe: 0, moderate: 3, minor: 1, current: '' },
        { name: 'Aerial thermography – June 2026', date: '2026-06-16', revision: '', findings: 5, severe: 1, moderate: 2, minor: 2, current: 'yes' },
      ],
      classes: [
        { name: 'Hot spot (cell)', description: 'A single hot cell or cell group.', levels: '1 Minor · 2 Moderate · 3 Severe', standardClass: 'Hot spot (cell)',
          reference: 'Made-up clause 5.2', findings: 2, highest: 'Severe' },
        { name: 'Soiling', description: 'Dirt or droppings shading the cells.', levels: '1 Minor · 2 Moderate', standardClass: 'Soiling', reference: '', findings: 1, highest: 'Minor' },
      ],
      standards: [{ code: 'MADE-UP 100-3', title: 'Made-up standard for thermography of PV plants' }],
      recommendations: [
        { refs: 'F-001', defects: 'Hot spot (cell) · Severe', location: 'Block A · String 4', action: 'Replace', when: 'By 2026-09-30', order: 10,
          reason: 'A made-up reason: the cell is damaged and heats the module.', status: 'Approved', decidedBy: 'A. Person', decidedAt: '2026-06-02',
          workOrder: '', outcome: '', critical: 'No' },
        { refs: 'F-003', defects: 'Soiling · Minor', location: 'Block A · String 7', action: 'Monitor', when: 'By the next inspection', order: 31,
          reason: 'Made up: clean at the next wash.', status: 'Approved', decidedBy: 'A. Person', decidedAt: '2026-06-02', workOrder: '', outcome: '', critical: 'No' }],
      tags: [{ name: 'Block A · String 4', findings: 2, severe: 1, moderate: 1, minor: 0, highest: 'Severe', _findings: ['F-001', 'F-002'] },
             { name: 'Block A · String 7', findings: 3, severe: 0, moderate: 1, minor: 2, highest: 'Moderate', _findings: ['F-003', 'F-004', 'F-005'] }],
      views: [{ name: 'Hot spots to repair', findings: 2, severe: 1, moderate: 1, minor: 0, highest: 'Severe', scope: 'This inspection', _findings: ['F-001', 'F-002'] }],
      equipment: [
        { name: 'Thermal camera 1', model: 'Made-up T640', kind: 'Camera', serial: 'MU-T640-0193', usedFor: 'Whole inspection: Thermal flights',
          specifications: 'Thermal: Resolution 640×512 px, NETD 40 mK', calibration: 'In calibration on 2026-06-16 (calibrated 2026-01-10, due 2027-01-10)',
          calibrationState: 'ok', certificate: 'CAL-2026-0110.pdf', owner: '' },
        { name: 'Survey drone', model: 'Made-up M300', kind: 'Drone', serial: 'MU-M300-77', usedFor: 'Thermal flights, Visual flights',
          specifications: 'Registration G-MADE', calibration: 'No calibration recorded', calibrationState: 'none', certificate: '', owner: '' },
      ],
      dataSets: [{ name: 'Thermal flight 1', source: 'Thermal images', type: 'Thermal', items: 412, equipment: 'Thermal camera 1, Survey drone', note: 'Clear sky, 850 W/m²', date: '2026-06-16' },
                 { name: 'Visual flight 1', source: 'Visual images', type: 'Visual', items: 398, equipment: 'Survey drone', note: '', date: '2026-06-16' }],
      conditions: [{ name: 'Thermal flight 1', type: 'Thermal', captured: '16 Jun 2026, 11:05–12:40 (Europe/London)', air: '19–21 °C', wind: '3.1 m/s, gusts 6.2 m/s',
                     cloud: '12 %', irradiance: '780–845 W/m²', rain: '0 mm (24 h before: 0 mm)', waves: '', state: 'Within the limits', events: '',
                     checks: 'Solar irradiance 780 W/m², at least 600 (IEA-PVPS T13-10:2018 guidance): within' },
                   { name: 'Visual flight 1', type: 'Visual', captured: '16 Jun 2026, 13:10–14:25 (Europe/London)', air: '21 °C', wind: '4.0 m/s, gusts 9.8 m/s',
                     cloud: '35 %', irradiance: '610–700 W/m²', rain: '0 mm (24 h before: 1.2 mm)', waves: '', state: 'No limits set', events: '', checks: '' }],
      timeLog: [{ time: '07:30', description: 'Toolbox talk, permit signed', comment: '' }, { time: '09:10', description: 'First flight, strings 1–6', comment: 'Wind 3 m/s' },
                { time: '13:40', description: 'Strings 7–12', comment: '' }, { time: '16:30', description: 'Data uploaded', comment: 'Two data sets' }],
      crew: [{ name: 'Alex Morgan', company: 'Northwind Inspection Services', role: 'Lead inspector', hours: 9 },
             { name: 'Robin Ellis', company: 'Northwind Inspection Services', role: 'Drone pilot', hours: 9 },
             { name: 'Jordan Lee', company: 'Contoso Renewables', role: 'Site escort', hours: 6 }],
      dayFindings: [{ class: 'Hot spot (cell)', severityLabel: 'Severe', severity: 3, count: 1 }, { class: 'Hot spot (cell)', severityLabel: 'Moderate', severity: 2, count: 1 },
                    { class: 'Soiling', severityLabel: 'Minor', severity: 1, count: 1 }],
      attention: [{ ref: 'F-001', class: 'Hot spot (cell)', severityLabel: 'Severe', location: 'Block A · String 4 · Module 12',
                    note: 'Hot spot of 21 K: isolate the string before work nearby.', link: 'https://app.example/review/sample?finding=F-001' }],
      // made-up UT readings and schedule (the Oil & gas and process sections' previews)
      cmls: [
        { name: 'CML-01', component: 'Shell', nominal: 12, tmin: 8.5, previous: 11.2, previousDate: '2022-06-10', reading: 10.8, points: '10.8, 11.0, 10.9',
          longRate: 0.13, shortRate: 0.1, remainingLife: 17.7, next: '2034-06-16', state: 'Within tmin' },
        { name: 'CML-02', component: 'Bottom head', nominal: 12, tmin: 8.5, previous: 10.1, previousDate: '2022-06-10', reading: 9.3, points: '9.3, 9.6',
          longRate: 0.27, shortRate: 0.2, remainingLife: 3, next: '2027-12-16', state: 'Within tmin' },
      ],
      schedule: [
        { title: 'External inspection', interval: '5 years', everyMonths: 60, last: '2026-06-16', next: '2031-06-16', basis: 'Profile (draft)' },
        { title: 'Internal inspection', interval: '10 years', everyMonths: 120, last: '2022-06-10', next: '2032-06-10', basis: 'The organisation' },
      ],
      revisions: [{ rev: '0', date: '2026-06-26', description: 'Issued for review', author: 'Alex Morgan', reviewer: 'Priya Shah', approver: 'Chris Taylor' }],
    },
    media,
  };
}
