# Upstream porting guide: Grainfather ESP/MQTT, GF30 cards and translations

This guide is for maintainers who want to selectively port the Grainfather-specific improvements from
`Jocke1970/grainfather_integration` into the original `fidley/grainfather_integration` (or another downstream
Grainfather integration). It is **a handoff and review guide, not a ready-made patch or a promise of API stability**.

- **Recommended fixed reference:** [v2026.11.0b3](https://github.com/Jocke1970/grainfather_integration/tree/v2026.11.0b3)
- **Moving development branch:** [brewassistant-grainfather](https://github.com/Jocke1970/grainfather_integration/tree/brewassistant-grainfather)
- **Feature notes and protocol evidence:** [BREWASSISTANT_CHANGES.md](../BREWASSISTANT_CHANGES.md)
- **Upstream repository:** [fidley/grainfather_integration](https://github.com/fidley/grainfather_integration)

The Grainfather fork is a standalone Home Assistant custom integration. **It does not require the
separate BrewAssistant integration**. BrewAssistant consumes the resulting HA entities and services,
but MQTT/ESP, GF30 entities and cards live within `custom_components/grainfather/`.

## Recommended porting strategy

Start from an upstream **dev branch**. Compare against a **specific tag or SHA**, not a constantly
moving branch, and import features in small independent pull requests:

1. ESP identification, MQTT connection and **read-only** live telemetry.
2. GF30 sensors, binary sensors, device associations and diagnostics.
3. Explicitly supervised target-temperature write, preserving all backend safety checks.
4. GF30 control/overview cards, visual editors and translations.
5. Optional unrelated frontend and REST enhancements only after separate review.

Do **not** merge the entire experimental branch wholesale or replace upstream files without reviewing
the differences. In particular, `__init__.py`, `api.py`, `coordinator.py` and `sensor.py` mix existing
integration behavior with new GF30 integration points.

## Source file map

All paths below are relative to the repository root.

| Area | Source paths | What needs to be ported or integrated |
| --- | --- | --- |
| ESP protocol/runtime | `custom_components/grainfather/esp_runtime.py` | MQTT topic helpers, credentials derivation, JSON event/meta parsers, runtime state, freshness handling, command construction, local-command echo filtering |
| MQTT transport | `custom_components/grainfather/esp_mqtt.py` | TLS MQTT client, topics/SUBACK, multi-device support, telemetry keepalive/reconnect, supervised target write and fresh-readback verification |
| REST discovery and model | `custom_components/grainfather/api.py` | Accessory/ESP identifiers, fermentation device mappings, live/REST history fallback; review changes against upstream rather than replacing the file |
| Coordinator | `custom_components/grainfather/coordinator.py` | Per-entry ESP runtime state and MQTT subscriber linkage |
| Integration setup | `custom_components/grainfather/__init__.py` | MQTT subscriber startup/reconciliation and stop, controller-target service, static JS resource registration |
| GF30 sensors | `custom_components/grainfather/sensor.py` | Live temperatures and target, controller diagnostics, transport/readback metadata, freshness-aware state |
| GF30 binary sensors | `custom_components/grainfather/binary_sensor.py` | Controller-online, heating/cooling, control-active and related per-device entities |
| Service/constant definitions | `custom_components/grainfather/services.yaml`, `custom_components/grainfather/const.py` | Explicit service schema, confirmation guard and shared names |
| GF30 UI | `custom_components/grainfather/www/grainfather-gf30-control-card.js` | **Both** the single-controller card **and** multi-GF30 overview, plus both visual editors, are in this one file |
| GF30 UI localization | `custom_components/grainfather/www/grainfather-gf30-i18n.js` | English/Swedish/Polish/German UI dictionaries and translator; imported by the GF30 card |
| HA integration localization | `custom_components/grainfather/strings.json`, `custom_components/grainfather/translations/` | Config/service/integration translations, including corresponding `en.json`, `sv.json`, `pl.json` and `de.json` |
| Regression tests | `tests/test_esp_runtime.py`, `tests/test_esp_mqtt.py`, `tests/test_mqtt_startup_recovery.py` | Protocol parsing, payloads, MQTT packets, identifier casing, transport, restart reconciliation |

The frontend JavaScript files are served from static paths registered in `__init__.py`. Copying
only the JS card without the localization module **and** resource registration is incomplete.

## Integration dependencies and important implementation details

### Device discovery and account context

- The REST/API snapshot must link a fermentation device to its ESP controller identifier and account
  context. The MQTT runtime then uses that identity to subscribe to `devices/<chip_id>/...`.
- **Preserve the exact case of device identifiers for outgoing MQTT topics**. Internal normalized
  lookup keys are different from the source identifier; lowercasing outgoing identifiers previously
  caused rejected subscriptions for mixed-case `prd-WFC-B12-...` devices.
- Multiple GF30s must retain independent device IDs, subscriptions, state and entity associations.
  SUBACK results must not be mistaken for a single-controller result.
- Keep Grainfather REST/history usable if live MQTT is unavailable. Do not silently turn a cached
  REST reading into a fresh MQTT event.

### MQTT runtime and control safety

- Broker connections use MQTT/TLS on port 8883, not an insecure plaintext fallback.
- The outbound command surface is intentionally **restricted**:
  - `command 23`: telemetry subscription maintenance, only approved `15` / `120` second values.
  - `command 0`: explicitly confirmed GF30 target-temperature change only.
- **Never expose a generic publish/control command** or add direct heater, cooling/pump, mode, OTA,
  profile, hysteresis or calibration writes as part of this port.
- The target service requires `confirm: true` and a **fresh inbound MQTT target-temperature
  readback** before reporting success. A successful local `writer.drain()` is not proof of device
  acceptance. Keep failure reporting and fail-closed behavior.
- Do not let outbound `command` topic echoes advance inbound telemetry freshness or impersonate
  independent target readback.
- Missing/stale events or ambiguous/mismatched device-to-entity mappings must disable UI writes.
- Keep credentials, account secrets and raw authentication material out of HA entity state and logs.
- Firmware-dependent diagnostic fields may be `unknown`. In particular, unknown OTA data must not
  be presented as an available firmware update.

### Frontend and translations

- Both `custom:grainfather-gf30-control-card` and `custom:grainfather-gf30-overview-card`,
  together with their editors, are implemented in `grainfather-gf30-control-card.js`.
- The UI imports `./grainfather-gf30-i18n.js`; preserve its relative resource path.
- Merge integration translations by **key**; do not overwrite newer upstream translation content.
  Preserve backend protocol keys and HA entity identifiers untranslated.
- A tester reported that newly deployed translations initially required clearing browser cache,
  after which language switching worked immediately. Consider versioned JS resource URLs /
  cache-busting; this is a **potential frontend delivery issue**, not proof of a translation bug.
- Polish wording was positively reviewed by the upstream author; native-speaker corrections
  remain welcome as small PRs.

## Verification gates for every port stage

1. **Static checks:** Python compilation, `python -m pytest -q`, focused tests in
   `tests/test_esp_runtime.py`, `tests/test_esp_mqtt.py` and
   `tests/test_mqtt_startup_recovery.py`, plus Ruff on newly touched Python files.
2. **HA/HACS checks:** Hassfest and HACS Validate; preserve integration configuration and service
   schemas. For frontend, check JavaScript syntax, translation-key parity, both cards and editors.
3. **Hardware read-only tests:** correct ESP association, live temperature/target/status,
   subscription and event freshness, REST fallback, restart and reconnect.
4. **Multi-device tests:** two controllers with case-sensitive ESP identifiers, correct per-device
   entity mapping, SUBACK partitioning, no control leakage across devices.
5. **Supervised write tests (separate gate):** deliberate explicit confirmation, stale-data block,
   rejection of ambiguous mappings, readback success/mismatch/timeout and no automatic retry.
   Test against real hardware only with an operator present and an appropriate safe target.
6. **Release:** publish only after tests pass at the **exact proposed release SHA**; use prereleases
   for field tests, and do not automatically promote experimental work to stable.

A passing Python test suite is **not** proof that live GF30 target writes work on every firmware.

## Ongoing upstream collaboration

For future changes, use small commits/PRs with labels or descriptions such as `mqtt-esp`,
`gf30-backend`, `gf30-ui` and `translations`; keep BrewAssistant-specific workflow changes out
of upstream-facing patches. Maintain a short compatibility note including:

- source reference tag/SHA and upstream base;
- changed files and integration points;
- protocol/control safety implications;
- CI status and hardware/firmware coverage;
- known limitations and required follow-up.

This guide documents a suggested workflow only. It does **not** mean that a separate upstream branch,
component split, or pull request has already been created.

## Suggested AI-assisted migration prompt

> Compare `Jocke1970/grainfather_integration` at the fixed tag `v2026.11.0b3`
> against `fidley/grainfather_integration` on a new dev branch.
> Port MQTT/ESP read-only telemetry first, then GF30 sensors, the explicitly
> confirmed target-write service and its fresh MQTT verification, and finally
> GF30 cards/editors/localization. Use this file map as a guide; **do not
> replace upstream modules wholesale**. Preserve existing functionality,
> account/device isolation, exact-case ESP topic identifiers, REST fallback,
> and all safety guards. Add focused regression tests and produce a sequence
> of reviewable PRs. Do not publish a release or send controller writes during
> migration without explicit human approval.
