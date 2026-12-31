import { describe, it, expect, vi, beforeEach } from 'vitest';

const { safeReply, hasConsent } = vi.hoisted(() => ({
  safeReply: vi.fn(),
  hasConsent: vi.fn(),
}));

vi.mock('../ui/reply.js', () => ({ safeReply }));
vi.mock('../services/PrivacyService.js', () => ({ PrivacyService: { hasConsent } }));

import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { requirePrivacyConsent } from './privacyGate.js';
import { PRIVACY_POLICY_VERSION } from '../utils/legal.js';

/** A command interaction with only the member the gate reads. */
function interaction(): ChatInputCommandInteraction {
  return { user: { id: 'user-1' } } as unknown as ChatInputCommandInteraction;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('requirePrivacyConsent', () => {
  it('continues without a prompt when the current consent exists', async () => {
    hasConsent.mockResolvedValueOnce(true);

    await expect(requirePrivacyConsent(interaction(), 'alerts', 'watch')).resolves.toBe(true);
    expect(hasConsent).toHaveBeenCalledWith('user-1', 'alerts');
    expect(safeReply).not.toHaveBeenCalled();
  });

  it('stops and explains the purpose, data and choices when consent is missing', async () => {
    hasConsent.mockResolvedValueOnce(false);

    await expect(requirePrivacyConsent(interaction(), 'alerts', 'watch')).resolves.toBe(false);

    const payload = safeReply.mock.calls[0][1];
    expect(payload.flags).toBe(MessageFlags.Ephemeral);
    const embed = payload.embeds[0].toJSON();
    expect(embed.title).toBe('Before I store this');
    expect(embed.description).toContain('Lê Tiến Đạt');
    expect(embed.description).toContain('price alerts (DM)');
    expect(embed.description).toContain(PRIVACY_POLICY_VERSION);
    const customIds = payload.components[0]
      .toJSON()
      .components.map((part: { custom_id?: string }) => part.custom_id);
    expect(customIds).toContain(`privacy:consent:accept:alerts:watch:${PRIVACY_POLICY_VERSION}`);
    expect(customIds).toContain('privacy:consent:decline');
  });
});
