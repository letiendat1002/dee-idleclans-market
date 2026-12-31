/**
 * The controller and policy facts every privacy surface shares.
 *
 * A policy date is also the consent version: when the public policy changes,
 * this value changes and every purpose asks for consent again. The page URLs
 * are the published site paths, not the local files.
 */
export const PRIVACY_POLICY_VERSION = '2026-12-31';

/** The individual who runs the bot, as named in the policy. */
export const CONTROLLER_NAME = 'Lê Tiến Đạt';

/** The public support and privacy contact. */
export const CONTACT_EMAIL = 'letiendat1002@gmail.com';

/** The published privacy policy. */
export const PRIVACY_URL = 'https://letiendat1002.github.io/dee-idleclans-market/privacy.html';

/** The published terms. */
export const TERMS_URL = 'https://letiendat1002.github.io/dee-idleclans-market/terms.html';

/** The purposes a user can consent to. */
export const PRIVACY_PURPOSES = ['alerts', 'digest', 'insight', 'vault'] as const;

/** One privacy purpose. */
export type PrivacyPurpose = (typeof PRIVACY_PURPOSES)[number];

/** The human label of a purpose. */
export const PRIVACY_PURPOSE_LABEL: Record<PrivacyPurpose, string> = {
  alerts: 'price alerts (DM)',
  digest: 'server market digest',
  insight: 'server market insights',
  vault: 'server clan vault feed',
};

/** What the bot stores for each purpose. */
export const PRIVACY_PURPOSE_DATA: Record<PrivacyPurpose, string> = {
  alerts:
    'your Discord user ID, the item, direction, threshold and alert state, and a cached DM channel ID',
  digest:
    'your Discord user ID as consent proof, the server and channel IDs, and the digest cadence',
  insight:
    'your Discord user ID as consent proof, the server and channel IDs, and the insight cadence',
  vault: 'your Discord user ID as consent proof, the server, channel and clan name',
};

/** The consent prompt text, frozen with the policy version it was shown under. */
export function privacyConsentNotice(purpose: PrivacyPurpose): string {
  return [
    `Controller: **${CONTROLLER_NAME}** · ${CONTACT_EMAIL}`,
    `Purpose: **${PRIVACY_PURPOSE_LABEL[purpose]}**`,
    `Data: ${PRIVACY_PURPOSE_DATA[purpose]}.`,
    '',
    'You can accept or decline below. Declining stores nothing; read-only commands like `/price` still work.',
    'You can see the data with `/privacy` and withdraw consent with `/privacy delete`.',
    `Policy version ${PRIVACY_POLICY_VERSION}: open Privacy Policy or Terms below.`,
  ].join('\n');
}

/** Where a consent was given; stored as a small event code. */
export const PRIVACY_SOURCES = [
  'watch',
  'price_watch',
  'watch_modal',
  'digest',
  'insight',
  'vault',
] as const;

/** One consent source. */
export type PrivacySource = (typeof PRIVACY_SOURCES)[number];

/** The source event each purpose may be recorded from. */
const PURPOSE_SOURCES: Record<PrivacyPurpose, readonly PrivacySource[]> = {
  alerts: ['watch', 'price_watch', 'watch_modal'],
  digest: ['digest'],
  insight: ['insight'],
  vault: ['vault'],
};

/** Whether a value is a known purpose. */
export function isPrivacyPurpose(value: string): value is PrivacyPurpose {
  return (PRIVACY_PURPOSES as readonly string[]).includes(value);
}

/** Whether a value is a known consent source. */
export function isPrivacySource(value: string): value is PrivacySource {
  return (PRIVACY_SOURCES as readonly string[]).includes(value);
}

/** Whether a known source is valid for a known purpose. */
export function isValidConsentPair(purpose: PrivacyPurpose, source: PrivacySource): boolean {
  return PURPOSE_SOURCES[purpose].includes(source);
}
