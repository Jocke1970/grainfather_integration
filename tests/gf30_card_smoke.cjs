// Dependency-free Home Assistant card smoke tests for GitHub Actions (Node 20+).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sourcePath = path.resolve(
  __dirname, '../custom_components/grainfather/www/grainfather-gf30-control-card.js',
);
const i18nPath = path.resolve(
  __dirname, '../custom_components/grainfather/www/grainfather-gf30-i18n.js',
);
const i18nSource = fs.readFileSync(i18nPath, 'utf8')
  .replace(/^export /gm, '');
const source = fs.readFileSync(sourcePath, 'utf8')
  .replace(/^import .*?;\r?\n/gm, '');

const html = (strings, ...values) => strings.reduce(
  (result, chunk, index) => result + chunk + (index < values.length ? String(values[index]) : ''),
  '',
);
const context = {
  LitElement: class {
    dispatchEvent(event) { this.lastEvent = event; }
    requestUpdate() {}
  },
  css: html,
  html,
  nothing: '',
  customElements: { define() {} },
  window: {},
  CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
  document: { createElement: (name) => ({ name }) },
};
vm.runInNewContext(i18nSource + '\n' + source + `
this.Card = GrainfatherGf30ControlCard;
this.Overview = GrainfatherGf30OverviewCard;
this.CardEditor = GrainfatherGf30ControlCardEditor;
this.OverviewEditor = GrainfatherGf30OverviewEditor;
this.discover = _gf30Discover;
this.i18n = GF30_TRANSLATIONS;
this.translate = gf30T;
`, context, {
  filename: sourcePath,
});
const Card = context.Card;

function fixture(options = {}) {
  const attrs = {
    grainfather_entity_type: 'fermentation_device',
    grainfather_measurement: 'temperature',
    device_id: 92245,
    controller_online: true,
    live_mqtt_transport_connected: true,
    live_mqtt_subscribed: true,
    live_mqtt_event_fresh: true,
  };
  const states = {
    'sensor.gf_temp': { state: '21.4', attributes: attrs },
    'sensor.gf_target': { state: '17.0', attributes: { device_id: 92245 } },
    'binary_sensor.gf_online': {
      state: 'on', attributes: {
        grainfather_entity_type: 'fermentation_device',
        grainfather_measurement: 'controller_online',
        device_id: 92245,
      },
    },
  };
  if (options.tempAttributes) Object.assign(attrs, options.tempAttributes);
  if (options.targetAttributes) {
    Object.assign(states['sensor.gf_target'].attributes, options.targetAttributes);
  }
  if (options.controllerState) states['binary_sensor.gf_online'].state = options.controllerState;
  if (options.targetState) states['sensor.gf_target'].state = options.targetState;
  if (options.missingOnline) delete states['binary_sensor.gf_online'];
  if (options.missingTarget) delete states['sensor.gf_target'];

  const card = new Card();
  card.setConfig({
    name: 'GF30',
    temperature_entity: 'sensor.gf_temp',
    target_entity: 'sensor.gf_target',
    online_entity: 'binary_sensor.gf_online',
    heating_entity: 'binary_sensor.gf_heating',
    cooling_entity: 'binary_sensor.gf_cooling',
    control_active_entity: 'binary_sensor.gf_active',
  });
  const calls = [];
  card.hass = {
    states,
    callService: async (...args) => { calls.push(args); },
  };
  return { card, calls };
}

async function main() {
  let test = fixture();
  assert.equal(test.card._controllerStatus().key, 'online');
  assert.equal(test.card._mqttStatus().key, 'online');
  assert.equal(test.card._canWrite(), true);
  assert.match(test.card.render(), /Connection diagnostics \/ entity mapping/);
  assert.match(test.card.render(), /MQTT LIVE/);

  test = fixture({ controllerState: 'off' });
  assert.equal(test.card._controllerStatus().key, 'offline');
  assert.equal(test.card._canWrite(), false);
  assert.match(test.card.render(), /Controller unavailable/);
  assert.match(test.card.render(), /Connection diagnostics/);
  await test.card._apply();
  assert.equal(test.calls.length, 0);

  test = fixture({ tempAttributes: { live_mqtt_transport_connected: false } });
  assert.equal(test.card._mqttStatus().key, 'offline');
  assert.equal(test.card._canWrite(), false);
  await test.card._apply();
  assert.equal(test.calls.length, 0);

  test = fixture({ tempAttributes: { live_mqtt_subscribed: false } });
  assert.equal(test.card._mqttStatus().label, 'MQTT NOT SUBSCRIBED');
  assert.equal(test.card._canWrite(), false);

  test = fixture({ tempAttributes: { live_mqtt_event_fresh: false } });
  assert.equal(test.card._mqttStatus().label, 'MQTT STALE');
  assert.equal(test.card._canWrite(), false);
  assert.match(test.card.render(), /REST\/history fallback/);

  test = fixture({ missingOnline: true });
  assert.equal(test.card._controllerStatus().key, 'unknown');
  assert.equal(test.card._canWrite(), false);
  assert.match(test.card.render(), /binary_sensor.gf_online \(not found\)/);

  test = fixture({ missingTarget: true });
  assert.equal(test.card._canWrite(), false);
  assert.match(test.card.render(), /sensor.gf_target \(not found\)/);

  test = fixture({ targetState: 'unknown' });
  assert.equal(test.card._currentTarget(), null);
  assert.equal(test.card._canWrite(), false);

  test = fixture({ targetAttributes: { device_id: 12345 } });
  assert.equal(test.card._canWrite(), false);
  assert.match(test.card.render(), /device ID mismatch/);

  test = fixture();
  test.card._config.device_id = 12345;
  assert.equal(test.card._canWrite(), false);
  assert.match(test.card.render(), /Configured device ID 12345 differs/);

  test = fixture();
  test.card.hass.states['sensor.gf_temp'].state = 'unknown';
  assert.equal(test.card._canWrite(), false);

  test = fixture();
  test.card._setDraft(21.5);
  test.card._arm();
  assert.equal(test.card._armed, true);
  await test.card._apply();
  assert.equal(test.calls.length, 1);
  assert.equal(test.calls[0][0], 'grainfather');
  assert.equal(test.calls[0][1], 'set_controller_target_temperature');
  assert.equal(test.calls[0][2].confirm, true);
  assert.equal(test.calls[0][2].device_id, 92245);
  assert.equal(test.calls[0][2].temperature, 21.5);

  // A second confirmation is required if the target changes after arming.
  const changedTarget = fixture();
  changedTarget.card._setDraft(21.5);
  changedTarget.card._arm();
  changedTarget.card.hass.states['sensor.gf_target'].state = '18.0';
  await changedTarget.card._apply();
  assert.equal(changedTarget.calls.length, 0);
  assert.match(changedTarget.card._error, /changed since arming/);

  // Loss of live telemetry immediately invalidates an armed draft.
  const disconnectedWhileArmed = fixture();
  disconnectedWhileArmed.card._setDraft(21.5);
  disconnectedWhileArmed.card._arm();
  disconnectedWhileArmed.card.hass.states['sensor.gf_temp']
    .attributes.live_mqtt_event_fresh = false;
  disconnectedWhileArmed.card.updated(new Map([['hass', true]]));
  assert.equal(disconnectedWhileArmed.card._armed, false);
  assert.match(disconnectedWhileArmed.card._error, /arm the target again/);

  // The target service cannot be called by bypassing the ARM step.
  const unarmed = fixture();
  unarmed.card._setDraft(21.5);
  await unarmed.card._apply();
  assert.equal(unarmed.calls.length, 0);
  assert.match(unarmed.card._error, /review and confirm/);

  // Two units with deliberately different targets and opposite online states.
  // Never pick the first matching entity from a different unit.
  const states = {
    'sensor.gf_1_temp': { state: '20.5', attributes: {
      grainfather_entity_type: 'fermentation_device',
      grainfather_measurement: 'temperature',
      controller_transport: 'esp_mqtt', device_id: 69883,
      controller_online: true, live_mqtt_transport_connected: true,
      live_mqtt_subscribed: true, live_mqtt_event_fresh: true,
      friendly_name: '#1 Temperature',
    } },
    'sensor.gf_1_target': { state: '20.0', attributes: {
      grainfather_entity_type: 'fermentation_device',
      grainfather_measurement: 'target_temperature', device_id: 69883,
    } },
    'binary_sensor.gf_1_online': { state: 'on', attributes: {
      grainfather_entity_type: 'fermentation_device',
      grainfather_measurement: 'controller_online', device_id: 69883,
    } },
    'sensor.gf_2_temp': { state: '16.5', attributes: {
      grainfather_entity_type: 'fermentation_device',
      grainfather_measurement: 'temperature',
      controller_transport: 'esp_mqtt', device_id: 92245,
      controller_online: false, live_mqtt_transport_connected: true,
      live_mqtt_subscribed: true, live_mqtt_event_fresh: true,
      friendly_name: '#2 Temperature',
    } },
    'sensor.gf_2_target': { state: '17.0', attributes: {
      grainfather_entity_type: 'fermentation_device',
      grainfather_measurement: 'target_temperature', device_id: 92245,
    } },
    'binary_sensor.gf_2_online': { state: 'off', attributes: {
      grainfather_entity_type: 'fermentation_device',
      grainfather_measurement: 'controller_online', device_id: 92245,
    } },
  };
  const registry = {
    devices: [
      { id: 'ha-one', name: 'GF30 #1' },
      { id: 'ha-two', name: 'GF30 #2' },
    ],
    entities: Object.keys(states).map((entity_id) => ({
      entity_id,
      device_id: entity_id.includes('gf_1_') ? 'ha-one' : 'ha-two',
      platform: 'grainfather',
    })),
  };
  const hass = { states, callService: async () => {} };
  const discovered = context.discover(hass, registry);
  assert.equal(discovered.length, 2);
  assert.equal(discovered[0].name, 'GF30 #1');
  assert.equal(discovered[0].target_entity, 'sensor.gf_1_target');
  assert.equal(discovered[0].online_entity, 'binary_sensor.gf_1_online');
  assert.equal(discovered[1].target_entity, 'sensor.gf_2_target');
  assert.equal(discovered[1].online_entity, 'binary_sensor.gf_2_online');
  assert.equal(discovered[0].issues.length, 0);
  assert.equal(discovered[1].issues.length, 0);

  const first = new Card();
  first.setConfig({ temperature_entity: 'sensor.gf_1_temp',
    target_entity: 'sensor.gf_1_target', online_entity: 'binary_sensor.gf_2_online' });
  first.hass = hass;
  first._registry = registry;
  assert.equal(first._canWrite(), false);
  assert.match(first.render(), /another or unverified GF30/);

  const second = new Card();
  second.setConfig({ temperature_entity: 'sensor.gf_2_temp',
    target_entity: 'sensor.gf_1_target', online_entity: 'binary_sensor.gf_2_online' });
  second.hass = hass;
  second._registry = registry;
  assert.equal(second._canWrite(), false);
  assert.match(second.render(), /device ID mismatch/);

  const editor = new context.CardEditor();
  editor.setConfig({ type: 'custom:grainfather-gf30-control-card' });
  editor.hass = hass;
  editor._registry = registry;
  editor._selectDevice('sensor.gf_1_temp');
  assert.equal(editor.lastEvent.type, 'config-changed');
  assert.equal(editor.lastEvent.detail.config.device_id, 69883);
  assert.equal(editor.lastEvent.detail.config.online_entity, 'binary_sensor.gf_1_online');
  editor._selectDevice('sensor.gf_2_temp');
  assert.equal(editor.lastEvent.detail.config.device_id, 92245);
  assert.equal(editor.lastEvent.detail.config.online_entity, 'binary_sensor.gf_2_online');
  assert.equal(editor.lastEvent.detail.config.target_entity, 'sensor.gf_2_target');

  const overview = new context.Overview();
  overview.setConfig({ type: 'custom:grainfather-gf30-overview-card' });
  overview.hass = hass;
  overview._registry = registry;
  assert.equal(overview._devices().length, 2);
  assert.match(overview.render(), /GF30 #1/);
  assert.match(overview.render(), /GF30 #2/);
  overview._select('sensor.gf_2_temp');
  assert.equal(overview._selectedDevice().id, 92245);
  overview._detailCard = { _armed: true };
  overview._detailConfigSignature = 'stale';
  overview._select('sensor.gf_1_temp');
  assert.equal(overview._detailCard, null);
  assert.equal(overview._detailConfigSignature, null);
  assert.equal(context.Overview.getStubConfig().columns, 2);
  assert.equal(Card.getStubConfig().temperature_entity, undefined);

  // Ambiguous target mappings must fail closed, not control a guessed target.
  states['sensor.gf_1_target_duplicate'] = { state: '18.0', attributes: {
    grainfather_entity_type: 'fermentation_device',
    grainfather_measurement: 'target_temperature', device_id: 69883,
  } };
  const ambiguous = context.discover(hass, registry);
  assert.equal(ambiguous[0].target_entity, undefined);
  assert.match(ambiguous[0].issues.join(','), /Ambiguous target sensors/);

  // Polish, Swedish and German must translate in cards, editor and overview.
  for (const [language, fragment] of [
    ['sv', 'Kvitterad måltemperaturstyrning'],
    ['pl', 'Nadzorowana zmiana temperatury docelowej'],
    ['de', 'Bestätigte Solltemperatursteuerung'],
  ]) {
    const localized = fixture();
    localized.card.hass.language = language;
    assert.match(localized.card.render(), new RegExp(fragment));
    assert.equal(context.translate({ language }, 'supervised'), fragment);
  }
  assert.equal(context.translate({ language: 'fr' }, 'arm'), 'ARM TARGET CHANGE');
  assert.equal(context.translate({ language: 'pl-PL' },
    'overview_target', { target: '4.0 °C' }), 'Docelowa: 4.0 °C');

  // Every locale must have the same keys as English, with matching variables.
  const english = Object.keys(context.i18n.en).sort();
  for (const [language, translations] of Object.entries(context.i18n)) {
    assert.equal(JSON.stringify(Object.keys(translations).sort()),
      JSON.stringify(english), `Missing locale keys: ${language}`);
    for (const key of english) {
      const expected = [...context.i18n.en[key].matchAll(/\\{([a-z_]+)\\}/g)]
        .map((match) => match[1]).sort();
      const actual = [...translations[key].matchAll(/\\{([a-z_]+)\\}/g)]
        .map((match) => match[1]).sort();
      assert.equal(JSON.stringify(actual), JSON.stringify(expected),
        `Locale interpolation mismatch: ${language}/${key}`);
    }
  }

  console.log('GF30 card: previous safety, multi-device, editor and locale checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
