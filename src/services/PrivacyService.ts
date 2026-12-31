/**
 * The use cases of consent and local erasure.
 *
 * A purpose is granted once per policy version; the gate checks the current
 * version, and the command records the source event code. Erasure is local and
 * transactional; backups keep a copy until their retention ends, which the
 * policy states.
 */
import {
  PrivacyRepository,
  type PrivacyDeleteCounts,
  type PrivacyConsentDbRow,
} from '../repositories/privacy.repository.js';
import {
  PRIVACY_POLICY_VERSION,
  privacyConsentNotice,
  type PrivacyPurpose,
} from '../utils/legal.js';

/** One current consent in the shape the command renders. */
export interface PrivacyConsentView {
  purpose: PrivacyPurpose;
  source: string;
  consentedAt: Date;
}

/** Turn a stored row into the view the command reads. */
function toConsentView(row: PrivacyConsentDbRow): PrivacyConsentView {
  return {
    purpose: row.purpose as PrivacyPurpose,
    source: row.source,
    consentedAt: row.consented_at instanceof Date ? row.consented_at : new Date(row.consented_at),
  };
}

export class PrivacyService {
  /** Whether the person has consented to one purpose at the current version. */
  static async hasConsent(userId: string, purpose: PrivacyPurpose): Promise<boolean> {
    return PrivacyRepository.hasConsent(userId, purpose, PRIVACY_POLICY_VERSION);
  }

  /** Record an explicit consent for the current policy version. */
  static async recordConsent(
    userId: string,
    purpose: PrivacyPurpose,
    source: string,
  ): Promise<void> {
    await PrivacyRepository.recordConsent(
      userId,
      purpose,
      PRIVACY_POLICY_VERSION,
      source,
      privacyConsentNotice(purpose),
    );
  }

  /** Return the current consents of one person. */
  static async listConsents(userId: string): Promise<PrivacyConsentView[]> {
    const rows = await PrivacyRepository.listConsents(userId, PRIVACY_POLICY_VERSION);

    return rows.map(toConsentView);
  }

  /**
   * Run one alert delivery under the user lock only while current consent exists.
   *
   * The dispatcher holds this across the final consent read, any cache write and
   * the awaited DM send. An erasure either wins the lock first (the delivery is
   * skipped) or waits until the delivery commits and then removes the consent
   * and cached channel.
   */
  static async withAlertConsent(userId: string, delivery: () => Promise<void>): Promise<boolean> {
    return PrivacyRepository.withConsent(userId, 'alerts', PRIVACY_POLICY_VERSION, delivery);
  }

  /** How many price alerts the person still has. */
  static async watchlistCount(userId: string): Promise<number> {
    return PrivacyRepository.countWatchlists(userId);
  }

  /** Delete the person's local data and detach legacy creator attribution. */
  static async deleteUserData(userId: string): Promise<PrivacyDeleteCounts> {
    return PrivacyRepository.deleteUserData(userId);
  }
}
