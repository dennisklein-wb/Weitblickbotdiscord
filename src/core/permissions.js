'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { env } = require('./env');

/**
 * Zentrale Berechtigungsprüfungen.
 * Team-Zugriff wird über konfigurierbare Rollen pro Modul (z.B. crm.teamRoles)
 * oder Discord-Administratorrechte gesteuert.
 */

function isOwner(userId) {
  return env.ownerIds.includes(userId);
}

function hasAdminPermission(member) {
  if (!member) return false;
  if (isOwner(member.id)) return true;
  return member.permissions?.has(PermissionFlagsBits.Administrator) === true;
}

/** Prüft, ob ein Mitglied zu einer der angegebenen Rollen gehört. */
function hasAnyRole(member, roleIds = []) {
  if (!member || !Array.isArray(roleIds) || roleIds.length === 0) return false;
  return roleIds.some((id) => member.roles?.cache?.has(id));
}

/**
 * Standard-Team-Zugriff: Owner, Administrator oder eine der Team-Rollen.
 * @param {import('discord.js').GuildMember} member
 * @param {string[]} teamRoles
 */
function isTeamMember(member, teamRoles = []) {
  return hasAdminPermission(member) || hasAnyRole(member, teamRoles);
}

/** Baut das Standard-Embed für fehlende Berechtigung. */
function denyEmbed(client, description = 'Dir fehlt die Berechtigung für diese Aktion.') {
  return {
    color: client?.theme?.danger ?? 0xe74c3c,
    description: `⛔ ${description}`,
  };
}

module.exports = {
  isOwner,
  hasAdminPermission,
  hasAnyRole,
  isTeamMember,
  denyEmbed,
};
