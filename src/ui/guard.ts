import type {
  ButtonInteraction,
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
  StringSelectMenuInteraction,
} from 'discord.js';
import { DeeError } from '../utils/errors.js';
import { safeReply } from './reply.js';

export async function answerRefusal(
  interaction:
    | ChatInputCommandInteraction
    | ModalSubmitInteraction
    | StringSelectMenuInteraction
    | ButtonInteraction,
  err: unknown,
): Promise<boolean> {
  if (!(err instanceof DeeError)) return false;
  await safeReply(interaction, { content: err.message, flags: 64 });
  return true;
}
