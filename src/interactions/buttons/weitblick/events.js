// events.js — Buttons der Event-Anmeldung/-Abmeldung.

import { MessageFlags } from 'discord.js';
import { getEvent, registerEventSignup, cancelEventSignup } from '../../../services/weitblickService.js';
import { updateEventMessage } from '../../../commands/Weitblick/modules/events.js';
import { truncate } from '../../../utils/wbHelpers.js';

export default [
  {
    name: 'event_register',
    async execute(interaction, client, args) {
      const id = String(args[0]);
      const ev = await getEvent(interaction.guildId, id);
      if (!ev) return interaction.reply({ content: 'Dieses Event existiert nicht mehr.', flags: MessageFlags.Ephemeral });
      if (ev.status !== 'geplant') return interaction.reply({ content: 'Für dieses Event ist keine Anmeldung mehr möglich.', flags: MessageFlags.Ephemeral });

      const res = await registerEventSignup(interaction.guildId, id, interaction.user.id);
      if (res.status === 'already') return interaction.reply({ content: 'Du bist bereits für dieses Event angemeldet.', flags: MessageFlags.Ephemeral });

      await updateEventMessage(client, res.event);
      if (res.status === 'waitlist') {
        return interaction.reply({ content: 'Das Event ist ausgebucht – du stehst jetzt auf der Warteliste und rückst bei Absagen nach.', flags: MessageFlags.Ephemeral });
      }
      return interaction.reply({ content: `Deine Anmeldung für **${truncate(ev.title, 200)}** ist eingetragen.`, flags: MessageFlags.Ephemeral });
    },
  },
  {
    name: 'event_cancel',
    async execute(interaction, client, args) {
      const id = String(args[0]);
      const ev = await getEvent(interaction.guildId, id);
      if (!ev) return interaction.reply({ content: 'Dieses Event existiert nicht mehr.', flags: MessageFlags.Ephemeral });

      const res = await cancelEventSignup(interaction.guildId, id, interaction.user.id);
      if (!res.changed) return interaction.reply({ content: 'Du bist für dieses Event nicht angemeldet.', flags: MessageFlags.Ephemeral });

      await updateEventMessage(client, res.event);
      const extra = res.promoted ? ` <@${res.promoted}> rückt von der Warteliste nach.` : '';
      return interaction.reply({ content: `Deine Anmeldung wurde storniert.${extra}`, flags: MessageFlags.Ephemeral });
    },
  },
];
