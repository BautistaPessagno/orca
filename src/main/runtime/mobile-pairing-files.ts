export const DEVICE_REGISTRY_FILENAME = 'orca-devices.json'
export const E2EE_KEYPAIR_FILENAME = 'orca-e2ee-keypair.json'
// Not migrated with the pair above: the migration needs every file present, and a Watch re-enrolls from its phone.
export const WATCH_DEVICE_REGISTRY_FILENAME = 'orca-watch-devices.json'

// Migrate these together so device tokens and E2EE material never split across dirs.
export const MOBILE_PAIRING_USERDATA_FILES = [
  DEVICE_REGISTRY_FILENAME,
  E2EE_KEYPAIR_FILENAME
] as const
