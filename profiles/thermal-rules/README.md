# Thermal rule sets

Named, versioned rule sets for thermal scans, published by Oceans AI to `thermal_rule_sets` (`dev/seed/publish_profiles.py`
publishes them with the profile library; `publishThermalRuleSet` in `functions/src/rulesets.ts`). An organisation picks
one for an asset class profile (or copies and adjusts it) on the profile page; the scan judges with the profile's copy
and records which rule set and version it used.

The scan itself (`services/thermal/utils/pv_scan.py`) is the same for every rule set: a rule set only gives its
parameters (conditions, thresholds, how each pattern maps to an action, a severity level and a class).

- `pv-iea-t13.json`: IEA-PVPS T13-10:2018 guidance (the default).
- `iec-62446-3-template.json`: the structure of IEC TS 62446-3:2017 with its values empty. Oceans AI does not supply
  IEC's values; an organisation holding the specification enters them, and scans refuse an incomplete rule set.
