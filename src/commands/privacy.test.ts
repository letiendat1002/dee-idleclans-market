import { describe, it, expect, vi, beforeEach } from 'vitest';

const { logger, safeReply, watchlistCount, listConsents, recordConsent, deleteUserData, removeDm } =
  vi.hoisted(() => ({
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    safeReply: vi.fn(),
    watchlistCount: vi.fn(),
    listConsents: vi.fn(),
    recordConsent: vi.fn(),
    deleteUserData: vi.fn(),
    removeDm: vi.fn(),
  }));

vi.mock('../utils/logger.js', () => ({ createLogger: () => logger }));
vi.mock('../ui/reply.js', () => ({ safeReply }));
vi.mock('../services/PrivacyService.js', () => ({
  PrivacyService: { watchlistCount, listConsents, recordConsent, deleteUserData },
}));
vi.mock('../services/DmChannelStore.js', () => ({ DmChannelStore: { remove: removeDm } }));

import { MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction } from 'discord.js';
import { builder, handle, handleButton } from './privacy.js';
import { PRIVACY_POLICY_VERSION } from '../utils/legal.js';

/** A command interaction with only the members `/privacy` reads. */
function command(subcommand: 'show' | 'delete'): ChatInputCommandInteraction {
  return {
    user: { id: 'user-1' },
    options: { getSubcommand: () => subcommand },
    deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
  } as unknown as ChatInputCommandInteraction;
}

/** A button interaction carrying one privacy custom id. */
function button(customId: string): ButtonInteraction {
  return {
    customId,
    user: { id: 'user-1' },
    deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
  } as unknown as ButtonInteraction;
}

beforeEach(() => {
  vi.clearAllMocks();
  watchlistCount.mockResolvedValue(2);
  listConsents.mockResolvedValue([
    { purpose: 'alerts', source: 'watch_modal', consentedAt: new Date('2026-12-31T10:00:00Z') },
  ]);
  recordConsent.mockResolvedValue(undefined);
  deleteUserData.mockResolvedValue({
    watchlists: 2,
    consents: 1,
    digestCreators: 0,
    insightCreators: 0,
    vaultCreators: 0,
  });
  removeDm.mockResolvedValue(undefined);
});

describe('/privacy command', () => {
  it('declares the show and delete subcommands', () => {
    const json = builder.toJSON();
    expect(json.name).toBe('privacy');
    expect(json.options?.map((option) => option.name)).toEqual(['show', 'delete']);
  });

  it('shows the stored counts and consent record privately', async () => {
    const interaction = command('show');

    await handle(interaction);

    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    const embed = (interaction.editReply as ReturnType<typeof vi.fn>).mock.calls[0][0].embeds[0];
    const description = embed.toJSON().description ?? '';
    expect(description).toContain('Lê Tiến Đạt');
    expect(description).toContain(PRIVACY_POLICY_VERSION);
    expect(description).toContain('Price alerts:** 2 stored');
    expect(description).toContain('alerts');
    expect(description).toContain('agreed 2026-12-31');
  });

  it('opens a confirmation without deleting anything', async () => {
    const interaction = command('delete');

    await handle(interaction);

    expect(deleteUserData).not.toHaveBeenCalled();
    expect(safeReply).toHaveBeenCalledTimes(1);
    const payload = safeReply.mock.calls[0][1];
    expect(payload.flags).toBe(MessageFlags.Ephemeral);
    expect(
      payload.components[0]
        .toJSON()
        .components.map((part: { custom_id: string }) => part.custom_id),
    ).toEqual(['privacy:delete:confirm', 'privacy:delete:cancel']);
  });
});

describe('/privacy buttons', () => {
  it('records an accepted consent and tells the person to run the command again', async () => {
    const interaction = button(
      `privacy:consent:accept:alerts:watch_modal:${PRIVACY_POLICY_VERSION}`,
    );

    await handleButton(interaction);

    expect(recordConsent).toHaveBeenCalledWith('user-1', 'alerts', 'watch_modal');
    expect(safeReply.mock.calls[0][1].content).toContain('Consent recorded');
  });

  it('refuses a consent prompt from a different policy version', async () => {
    const interaction = button('privacy:consent:accept:alerts:watch_modal:2026-12-01');

    await handleButton(interaction);

    expect(recordConsent).not.toHaveBeenCalled();
    expect(safeReply.mock.calls[0][1].content).toContain('no longer valid');
  });

  it('refuses a known purpose and source that do not belong together', async () => {
    const interaction = button(`privacy:consent:accept:alerts:digest:${PRIVACY_POLICY_VERSION}`);

    await handleButton(interaction);

    expect(recordConsent).not.toHaveBeenCalled();
    expect(safeReply.mock.calls[0][1].content).toContain('no longer valid');
  });

  it('refuses a consent button with an unknown purpose or source', async () => {
    const interaction = button('privacy:consent:accept:marketing:web');

    await handleButton(interaction);

    expect(recordConsent).not.toHaveBeenCalled();
    expect(safeReply.mock.calls[0][1].content).toContain('no longer valid');
  });

  it('records nothing when consent is declined', async () => {
    const interaction = button('privacy:consent:decline');

    await handleButton(interaction);

    expect(recordConsent).not.toHaveBeenCalled();
    expect(safeReply.mock.calls[0][1].content).toContain('Declined');
  });

  it('erases local data and clears the cached DM channel after confirmation', async () => {
    const interaction = button('privacy:delete:confirm');

    await handleButton(interaction);

    expect(deleteUserData).toHaveBeenCalledWith('user-1');
    expect(removeDm).toHaveBeenCalledWith('user-1');
    expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    const embed = (interaction.editReply as ReturnType<typeof vi.fn>).mock.calls[0][0].embeds[0];
    expect(embed.toJSON().title).toBe('Your data was deleted');
    expect(embed.toJSON().description).toContain(
      'Removed **2** price alerts and **1** consent record',
    );
  });

  it('deletes nothing when the confirmation is cancelled', async () => {
    const interaction = button('privacy:delete:cancel');

    await handleButton(interaction);

    expect(deleteUserData).not.toHaveBeenCalled();
    expect(removeDm).not.toHaveBeenCalled();
    expect(safeReply.mock.calls[0][1].content).toBe('Nothing was deleted.');
  });
});
