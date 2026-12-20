// wbPermission.js — Zentrale Berechtigungsprüfungen für die Weitblick-Module.

import { PermissionFlagsBits } from 'discord.js';
import { isBotOwner } from '../config/bot.js';
import { createEmbed } from './embeds.js';
import { WB_THEME } from '../config/weitblick.js';

export function isOwner(userId) {
  return isBotOwner(userId);
}

export function hasAdminPermission(member) {
  if (!member) return false;
  if (isBotOwner(member.id)) return true;
  return member.permissions?.has(PermissionFlagsBits.Administrator) === true;
}

/** Prüft, ob ein Mitglied zu einer der angegebenen Rollen gehört. */
export function hasAnyRole(member, roleIds = []) {
  if (!member || !Array.isArray(roleIds) || roleIds.length === 0) return false;
  return roleIds.some((id) => member.roles?.cache?.has(id));
}

/** Standard-Team-Zugriff: Owner, Administrator oder eine der Team-Rollen. */
export function isTeamMember(member, teamRoles = []) {
  return hasAdminPermission(member) || hasAnyRole(member, teamRoles);
}

/** Baut das Standard-Embed für fehlende Berechtigung. */
export function denyEmbed(description = 'Dir fehlt die Berechtigung für diese Aktion.') {
  return createEmbed({ description: `⛔ ${description}`, color: WB_THEME.danger });
}
