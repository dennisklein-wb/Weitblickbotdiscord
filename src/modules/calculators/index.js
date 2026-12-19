'use strict';

const {
  SlashCommandBuilder,
  MessageFlags,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');

const { hasAdminPermission, denyEmbed } = require('../../core/permissions');
const { embed, success, error, info, theme } = require('../../utils/embeds');
const { formatEuro, formatNumber, formatPercent, truncate } = require('../../utils/helpers');
const { increment } = require('../../services/analyticsService');

const MODULE = 'calculators';

const DISCLAIMER =
  'Diese Berechnung ist eine **unverbindliche, bildungsorientierte Schätzung – keine individuelle Finanzberatung**. ' +
  'Alle Werte beruhen auf vereinfachten Annahmen und können von deiner realen Situation abweichen. Bitte ziehe für persönliche Entscheidungen eine qualifizierte Fachperson hinzu.';

/* -------------------------------------------------------------------------- */
/* Rechner-Registry                                                            */
/* -------------------------------------------------------------------------- */

const CALCS = [
  {
    name: 'zinseszins',
    label: 'Zinseszinsrechner',
    short: 'Zinseszins',
    emoji: '📈',
    description: 'Endkapital aus Startkapital und monatlichen Sparraten',
    options: [
      { name: 'startkapital', desc: 'Startkapital in €', min: 0 },
      { name: 'monatliche_sparrate', desc: 'Monatliche Sparrate in €', min: 0 },
      { name: 'jahre', desc: 'Anlagedauer in Jahren', min: 1, max: 60 },
      { name: 'rendite_pct', desc: 'Jährliche Rendite in %', min: 0, max: 30 },
    ],
    modal: [
      { id: 'startkapital', label: 'Startkapital (€)' },
      { id: 'monatliche_sparrate', label: 'Monatliche Sparrate (€)' },
      { id: 'jahre', label: 'Anlagedauer (Jahre)' },
      { id: 'rendite_pct', label: 'Jährliche Rendite (%)' },
    ],
    assumptions: 'Monatliche Verzinsung (nominal), Sparraten am Monatsende, konstante Rendite – ohne Steuern, Kosten und Inflation.',
    compute(v) {
      const r = v.rendite_pct / 100 / 12;
      const n = Math.max(1, Math.round(v.jahre * 12));
      const growth = Math.pow(1 + r, n);
      const fv = r === 0 ? v.startkapital + v.monatliche_sparrate * n : v.startkapital * growth + v.monatliche_sparrate * ((growth - 1) / r);
      const paid = v.startkapital + v.monatliche_sparrate * n;
      return {
        fields: [
          { name: 'Endkapital', value: formatEuro(fv), inline: true },
          { name: 'Eingezahlt', value: formatEuro(paid), inline: true },
          { name: 'Zinsertrag', value: formatEuro(fv - paid), inline: true },
          { name: 'Dauer', value: `${formatNumber(n, 0)} Monate`, inline: true },
        ],
      };
    },
  },
  {
    name: 'rentenluecke',
    label: 'Rentenlücken-Rechner',
    short: 'Rentenlücke',
    emoji: '👵',
    description: 'Monatliche Lücke und benötigtes Kapital für den Ruhestand',
    options: [
      { name: 'alter', desc: 'Aktuelles Alter', min: 15, max: 90 },
      { name: 'rentenalter', desc: 'Geplantes Rentenalter', min: 40, max: 90 },
      { name: 'erwartete_rente_monatlich', desc: 'Erwartete Rente €/Monat', min: 0 },
      { name: 'gewuenschtes_einkommen_monatlich', desc: 'Gewünschtes Einkommen €/Monat', min: 0 },
    ],
    modal: [
      { id: 'alter', label: 'Aktuelles Alter' },
      { id: 'rentenalter', label: 'Geplantes Rentenalter' },
      { id: 'erwartete_rente_monatlich', label: 'Erwartete Rente (€/Monat)' },
      { id: 'gewuenschtes_einkommen_monatlich', label: 'Gewünschtes Einkommen (€/M)' },
    ],
    assumptions: 'Reale Betrachtung (heutige Kaufkraft). 4-%-Regel: jährliche Entnahme 4 % des Kapitals. Annuitätenvariante: 3 % reale Rendite p. a., Entnahme bis Alter 95.',
    compute(v) {
      const bisRente = Math.max(0, v.rentenalter - v.alter);
      const luecke = Math.max(0, v.gewuenschtes_einkommen_monatlich - v.erwartete_rente_monatlich);
      const jahresLuecke = luecke * 12;
      const kapital4 = jahresLuecke / 0.04;
      const nEnt = Math.max(1, 95 - v.rentenalter);
      const rr = 0.03;
      const annuitaet = rr === 0 ? jahresLuecke * nEnt : jahresLuecke * ((1 - Math.pow(1 + rr, -nEnt)) / rr);
      return {
        fields: [
          { name: 'Monatliche Lücke', value: formatEuro(luecke), inline: true },
          { name: 'Jahre bis Rente', value: formatNumber(bisRente, 0), inline: true },
          { name: 'Kapital (4-%-Regel)', value: formatEuro(kapital4), inline: true },
          { name: 'Kapital (Annuität)', value: formatEuro(annuitaet), inline: true },
          { name: 'Entnahmedauer', value: `${nEnt} Jahre (bis 95)`, inline: true },
        ],
      };
    },
  },
  {
    name: 'budget',
    label: 'Budget-Rechner',
    short: 'Budget',
    emoji: '🧾',
    description: 'Sparpotenzial und Sparquote aus Einnahmen und Ausgaben',
    options: [
      { name: 'netto_einkommen', desc: 'Monatliches Nettoeinkommen €', min: 0 },
      { name: 'fixkosten', desc: 'Monatliche Fixkosten €', min: 0 },
      { name: 'variable_ausgaben', desc: 'Monatliche variable Ausgaben €', min: 0 },
    ],
    modal: [
      { id: 'netto_einkommen', label: 'Nettoeinkommen (€/Monat)' },
      { id: 'fixkosten', label: 'Fixkosten (€/Monat)' },
      { id: 'variable_ausgaben', label: 'Variable Ausgaben (€/Monat)' },
    ],
    assumptions: 'Sparpotenzial = Nettoeinkommen − Fixkosten − variable Ausgaben. Ohne Sonderzahlungen, Raten oder Einmalkosten.',
    compute(v) {
      const sparpotenzial = v.netto_einkommen - v.fixkosten - v.variable_ausgaben;
      const quote = v.netto_einkommen > 0 ? (sparpotenzial / v.netto_einkommen) * 100 : 0;
      const ausgaben = v.fixkosten + v.variable_ausgaben;
      return {
        fields: [
          { name: 'Sparpotenzial', value: formatEuro(sparpotenzial), inline: true },
          { name: 'Sparquote', value: formatPercent(quote), inline: true },
          { name: 'Gesamtausgaben', value: formatEuro(ausgaben), inline: true },
        ],
      };
    },
  },
  {
    name: 'hypothek',
    label: 'Hypotheken-/Annuitätenrechner',
    short: 'Hypothek',
    emoji: '🏠',
    description: 'Darlehen, Monatsrate, Restschuld und Zinsen',
    options: [
      { name: 'kaufpreis', desc: 'Kaufpreis €', min: 0 },
      { name: 'eigenkapital', desc: 'Eigenkapital €', min: 0 },
      { name: 'nebenkosten_pct', desc: 'Kaufnebenkosten %', min: 0, max: 30 },
      { name: 'zinssatz_pct', desc: 'Sollzinssatz % p. a.', min: 0, max: 20 },
      { name: 'tilgung_pct', desc: 'Anfängliche Tilgung % p. a.', min: 0, max: 20 },
      { name: 'jahre', desc: 'Betrachtungszeitraum (Jahre)', min: 1, max: 40 },
    ],
    modal: null,
    assumptions: 'Annuität = Darlehen × (Sollzins + Anfangstilgung). Monatliche Verrechnung des Sollzinses. Restschuld nach dem Betrachtungszeitraum – konstante Rate.',
    compute(v) {
      const nebenkosten = (v.kaufpreis * v.nebenkosten_pct) / 100;
      const gesamtkosten = v.kaufpreis + nebenkosten;
      const darlehen = Math.max(0, gesamtkosten - v.eigenkapital);
      const rate = (darlehen * (v.zinssatz_pct + v.tilgung_pct)) / 100 / 12;
      const rm = v.zinssatz_pct / 100 / 12;
      const n = Math.max(1, Math.round(v.jahre * 12));
      const growth = Math.pow(1 + rm, n);
      const rest = rm === 0 ? Math.max(0, darlehen - rate * n) : Math.max(0, darlehen * growth - rate * ((growth - 1) / rm));
      const gezahlt = rate * n;
      const zinsen = Math.max(0, gezahlt - (darlehen - rest));
      return {
        fields: [
          { name: 'Darlehenssumme', value: formatEuro(darlehen), inline: true },
          { name: 'Monatliche Rate', value: formatEuro(rate), inline: true },
          { name: 'Kaufnebenkosten', value: formatEuro(nebenkosten), inline: true },
          { name: `Restschuld (${n} Monate)`, value: formatEuro(rest), inline: true },
          { name: 'Gesamtzinsen (Zeitraum)', value: formatEuro(zinsen), inline: true },
        ],
      };
    },
  },
  {
    name: 'sparziel',
    label: 'Sparziel-Rechner',
    short: 'Sparziel',
    emoji: '🎯',
    description: 'Benötigte Dauer oder erforderliche Sparrate für ein Ziel',
    options: [
      { name: 'ziel', desc: 'Zielbetrag €', min: 0 },
      { name: 'startkapital', desc: 'Startkapital €', min: 0 },
      { name: 'monatliche_sparrate', desc: 'Monatliche Sparrate €', min: 0 },
      { name: 'rendite_pct', desc: 'Jährliche Rendite %', min: 0, max: 30 },
      { name: 'jahre', desc: 'Optional: gewünschter Zielhorizont (Jahre)', min: 0, max: 60, required: false },
    ],
    modal: [
      { id: 'ziel', label: 'Zielbetrag (€)' },
      { id: 'startkapital', label: 'Startkapital (€)' },
      { id: 'monatliche_sparrate', label: 'Monatliche Sparrate (€)' },
      { id: 'rendite_pct', label: 'Jährliche Rendite (%)' },
      { id: 'jahre', label: 'Optional: Zielhorizont (Jahre)', required: false },
    ],
    assumptions: 'Monatliche Verzinsung, Sparraten am Monatsende, konstante Rendite – ohne Steuern, Kosten und Inflation.',
    compute(v) {
      const r = v.rendite_pct / 100 / 12;
      const ziel = v.ziel;
      const P = v.startkapital;
      const PMT = v.monatliche_sparrate;

      if (v.jahre && v.jahre > 0) {
        const n = Math.max(1, Math.round(v.jahre * 12));
        const growth = Math.pow(1 + r, n);
        let req;
        if (r === 0) req = (ziel - P) / n;
        else req = ((ziel - P * growth) * r) / (growth - 1);
        return {
          fields: [
            { name: 'Erforderliche Sparrate', value: formatEuro(Math.max(0, req)), inline: true },
            { name: 'Zielbetrag', value: formatEuro(ziel), inline: true },
            { name: 'Horizont', value: `${formatNumber(n, 0)} Monate`, inline: true },
          ],
        };
      }

      let n;
      if (r === 0) n = PMT > 0 ? (ziel - P) / PMT : Infinity;
      else n = Math.log((ziel + PMT / r) / (P + PMT / r)) / Math.log(1 + r);
      if (!Number.isFinite(n) || n <= 0) {
        return {
          fields: [
            { name: 'Ergebnis', value: 'Mit den angegebenen Werten lässt sich das Sparziel nicht in endlicher Zeit erreichen.' },
          ],
        };
      }
      return {
        fields: [
          { name: 'Benötigte Dauer', value: `${formatNumber(Math.ceil(n), 0)} Monate`, inline: true },
          { name: 'Entspricht ca.', value: `${formatNumber(n / 12, 1)} Jahre`, inline: true },
          { name: 'Zielbetrag', value: formatEuro(ziel), inline: true },
        ],
      };
    },
  },
  {
    name: 'inflation',
    label: 'Inflationsrechner',
    short: 'Inflation',
    emoji: '💸',
    description: 'Realer Kaufkraftverlust eines Betrags',
    options: [
      { name: 'betrag', desc: 'Betrag €', min: 0 },
      { name: 'inflationsrate_pct', desc: 'Jährliche Inflationsrate %', min: 0, max: 30 },
      { name: 'jahre', desc: 'Zeitraum (Jahre)', min: 1, max: 60 },
    ],
    modal: [
      { id: 'betrag', label: 'Betrag (€)' },
      { id: 'inflationsrate_pct', label: 'Inflationsrate (%)' },
      { id: 'jahre', label: 'Zeitraum (Jahre)' },
    ],
    assumptions: 'Konstante jährliche Inflationsrate, ohne Zinsen/Rendite. Realkaufkraft = Betrag ÷ (1 + Rate)^Jahre.',
    compute(v) {
      const real = v.betrag / Math.pow(1 + v.inflationsrate_pct / 100, v.jahre);
      const verlust = v.betrag - real;
      const pct = v.betrag > 0 ? (verlust / v.betrag) * 100 : 0;
      return {
        fields: [
          { name: 'Reale Kaufkraft', value: formatEuro(real), inline: true },
          { name: 'Kaufkraftverlust', value: formatEuro(verlust), inline: true },
          { name: 'Verlust in %', value: formatPercent(pct), inline: true },
        ],
      };
    },
  },
  {
    name: 'versicherung',
    label: 'Versicherungs-Check',
    short: 'Versicherung',
    emoji: '🛡️',
    description: 'Strukturierte Checkliste relevanter Absicherungen',
    options: [],
    modal: null,
    noInput: true,
    assumptions: 'Reine Checkliste zur Orientierung – ohne Bewertung oder Empfehlung.',
    compute() {
      const items = [
        '☐ Private Haftpflichtversicherung',
        '☐ Berufsunfähigkeitsversicherung',
        '☐ Hausratversicherung',
        '☐ Unfallversicherung',
        '☐ Risikolebensversicherung',
        '☐ Krankenversicherung',
      ];
      return {
        fields: [
          { name: 'Absicherungs-Checkliste', value: items.join('\n') },
          { name: 'Hinweis zur Nutzung', value: 'Diese Übersicht dient als Gesprächsgrundlage. Sie bewertet deine Absicherung nicht.' },
        ],
      };
    },
  },
  {
    name: 'etf',
    label: 'ETF-Kostenvergleich',
    short: 'ETF-Vergleich',
    emoji: '📊',
    description: 'Vergleich zweier ETFs inkl. laufender Kosten (TER)',
    options: [
      { name: 'start', desc: 'Startkapital €', min: 0 },
      { name: 'sparplan', desc: 'Monatliche Sparrate €', min: 0 },
      { name: 'jahre', desc: 'Anlagedauer (Jahre)', min: 1, max: 60 },
      { name: 'ter_a_pct', desc: 'TER ETF A % p. a.', min: 0, max: 5 },
      { name: 'ter_b_pct', desc: 'TER ETF B % p. a.', min: 0, max: 5 },
      { name: 'rendite_pct', desc: 'Bruttorendite vor Kosten % p. a.', min: 0, max: 30 },
    ],
    modal: null,
    assumptions: 'Rendite = Bruttorendite − TER, monatliche Verzinsung, Sparraten am Monatsende. Weitere Kosten/Steuern nicht enthalten.',
    compute(v) {
      const n = Math.max(1, Math.round(v.jahre * 12));
      const fv = (ter) => {
        const r = (v.rendite_pct - ter) / 100 / 12;
        const growth = Math.pow(1 + r, n);
        return r === 0 ? v.start + v.sparplan * n : v.start * growth + v.sparplan * ((growth - 1) / r);
      };
      const a = fv(v.ter_a_pct);
      const b = fv(v.ter_b_pct);
      const gross = fv(0);
      return {
        fields: [
          { name: `ETF A (TER ${formatPercent(v.ter_a_pct)})`, value: formatEuro(a), inline: true },
          { name: `ETF B (TER ${formatPercent(v.ter_b_pct)})`, value: formatEuro(b), inline: true },
          { name: 'Differenz (A − B)', value: formatEuro(a - b), inline: true },
          { name: 'Kosten ETF A (gesamt)', value: formatEuro(gross - a), inline: true },
          { name: 'Kosten ETF B (gesamt)', value: formatEuro(gross - b), inline: true },
        ],
      };
    },
  },
  {
    name: 'notgroschen',
    label: 'Notgroschen-Rechner',
    short: 'Notgroschen',
    emoji: '🚨',
    description: 'Empfohlener Notgroschen (3–6 Monatsausgaben)',
    options: [{ name: 'monatliche_ausgaben', desc: 'Monatliche Ausgaben €', min: 0 }],
    modal: [{ id: 'monatliche_ausgaben', label: 'Monatliche Ausgaben (€)' }],
    assumptions: 'Notgroschen = 3 bis 6 Monatsausgaben auf einem jederzeit verfügbaren Konto.',
    compute(v) {
      return {
        fields: [
          { name: 'Empfehlung (Spanne)', value: `${formatEuro(v.monatliche_ausgaben * 3)} – ${formatEuro(v.monatliche_ausgaben * 6)}`, inline: false },
          { name: 'Untergrenze (3 Monate)', value: formatEuro(v.monatliche_ausgaben * 3), inline: true },
          { name: 'Obergrenze (6 Monate)', value: formatEuro(v.monatliche_ausgaben * 6), inline: true },
        ],
      };
    },
  },
  {
    name: 'nettoeinkommen',
    label: 'Nettoeinkommen-Schätzer',
    short: 'Netto-Schätzer',
    emoji: '🧮',
    description: 'Grobe Netto-Schätzung aus dem Bruttojahreseinkommen',
    options: [{ name: 'brutto_jahr', desc: 'Bruttojahreseinkommen €', min: 0 }],
    modal: [{ id: 'brutto_jahr', label: 'Bruttojahreseinkommen (€)' }],
    assumptions:
      'Sehr grobe Näherung: Sozialversicherung AN-Anteil pauschal 20,15 %, Werbungskostenpauschale 1.230 €, Sonderausgabenpauschale 36 €, Einkommensteuer nach Grundtarif (Tarifwerte 2024). Ohne Kirchensteuer, Kinderfreibeträge, Beitragsbemessungsgrenzen und regionale Zusatzbeiträge. Steuerklasse/Region ändern das Ergebnis deutlich.',
    compute(v) {
      const brutto = v.brutto_jahr;
      const sozial = brutto * 0.2015;
      const zvE = Math.max(0, brutto - sozial - 1230 - 36);
      let steuer;
      if (zvE <= 11604) steuer = 0;
      else if (zvE <= 17005) {
        const y = (zvE - 11604) / 10000;
        steuer = (932.3 * y + 1400) * y;
      } else if (zvE <= 66760) {
        const z = (zvE - 17005) / 10000;
        steuer = (176.64 * z + 2397) * z + 1025.38;
      } else if (zvE <= 277825) steuer = 0.42 * zvE - 10602.13;
      else steuer = 0.45 * zvE - 18936.88;
      const nettoJahr = brutto - sozial - steuer;
      return {
        fields: [
          { name: 'Netto / Jahr (geschätzt)', value: formatEuro(nettoJahr), inline: true },
          { name: 'Netto / Monat (geschätzt)', value: formatEuro(nettoJahr / 12), inline: true },
          { name: 'Abzüge gesamt', value: formatEuro(sozial + steuer), inline: true },
          { name: 'davon Sozialabgaben', value: formatEuro(sozial), inline: true },
          { name: 'davon Lohnsteuer', value: formatEuro(steuer), inline: true },
        ],
      };
    },
  },
  {
    name: 'immobilienrendite',
    label: 'Immobilien-Rendite',
    short: 'Immo-Rendite',
    emoji: '🏢',
    description: 'Brutto- und Nettomietrendite einer Immobilie',
    options: [
      { name: 'kaufpreis', desc: 'Kaufpreis €', min: 0 },
      { name: 'kaltmiete_monatlich', desc: 'Kaltmiete €/Monat', min: 0 },
      { name: 'kosten', desc: 'Jährliche nicht umlagefähige Kosten €', min: 0 },
      { name: 'eigenkapital', desc: 'Eingesetztes Eigenkapital €', min: 0 },
    ],
    modal: [
      { id: 'kaufpreis', label: 'Kaufpreis (€)' },
      { id: 'kaltmiete_monatlich', label: 'Kaltmiete (€/Monat)' },
      { id: 'kosten', label: 'Jährl. nicht umlagef. Kosten (€)' },
      { id: 'eigenkapital', label: 'Eigenkapital (€)' },
    ],
    assumptions: '„kosten“ = jährliche nicht umlagefähige Kosten (Bewirtschaftung, Rücklagen, Verwaltung). Bruttorendite = Jahreskaltmiete ÷ Kaufpreis. Kaufnebenkosten, Finanzierung, Steuern und Leerstand nicht berücksichtigt.',
    compute(v) {
      const jahresMiete = v.kaltmiete_monatlich * 12;
      const brutto = v.kaufpreis > 0 ? (jahresMiete / v.kaufpreis) * 100 : 0;
      const netto = v.kaufpreis > 0 ? ((jahresMiete - v.kosten) / v.kaufpreis) * 100 : 0;
      const ekRendite = v.eigenkapital > 0 ? ((jahresMiete - v.kosten) / v.eigenkapital) * 100 : 0;
      return {
        fields: [
          { name: 'Brutto-Mietrendite', value: formatPercent(brutto), inline: true },
          { name: 'Netto-Mietrendite', value: formatPercent(netto), inline: true },
          { name: 'Rendite auf Eigenkapital', value: formatPercent(ekRendite), inline: true },
          { name: 'Jahreskaltmiete', value: formatEuro(jahresMiete), inline: true },
        ],
      };
    },
  },
  {
    name: 'sparquote',
    label: 'Sparquoten-Rechner',
    short: 'Sparquote',
    emoji: '💰',
    description: 'Sparquote aus Einkommen und Sparbetrag',
    options: [
      { name: 'einkommen', desc: 'Monatliches Einkommen €', min: 0 },
      { name: 'sparen', desc: 'Monatlich gesparter Betrag €', min: 0 },
    ],
    modal: [
      { id: 'einkommen', label: 'Monatliches Einkommen (€)' },
      { id: 'sparen', label: 'Monatliches Sparen (€)' },
    ],
    assumptions: 'Sparquote = Sparbetrag ÷ Einkommen. Werte müssen sich auf den gleichen Zeitraum beziehen.',
    compute(v) {
      const quote = v.einkommen > 0 ? (v.sparen / v.einkommen) * 100 : 0;
      return {
        fields: [
          { name: 'Sparquote', value: formatPercent(quote), inline: true },
          { name: 'Jährliches Sparvolumen', value: formatEuro(v.sparen * 12), inline: true },
        ],
      };
    },
  },
  {
    name: 'finanzcheck',
    label: 'Finanz-Check',
    short: 'Finanz-Check',
    emoji: '🗺️',
    description: 'Selbsteinschätzung zu zentralen Finanzthemen',
    options: [],
    modal: null,
    noInput: true,
    assumptions: 'Reine Selbsteinschätzung ohne Bewertung – keine individuelle Beratung.',
    compute() {
      return {
        fields: [
          { name: 'Anleitung', value: 'Beantworte jede Zeile für dich mit ✅ (erledigt), 🟡 (teilweise) oder 🔴 (offen).' },
          { name: 'Altersvorsorge', value: 'Habe ich eine klare Vorsorge-Strategie (gesetzlich + privat/bAV)?' },
          { name: 'Vermögensaufbau', value: 'Investiere ich regelmäßig und breit gestreut (z. B. ETF-Sparplan)?' },
          { name: 'Versicherung', value: 'Sind existenzielle Risiken abgesichert (Haftpflicht, BU, Kranken)?' },
          { name: 'Immobilien', value: 'Ist mein Immobilienwunsch realistisch finanziert (Eigenkapital, Rate)?' },
          { name: 'Budget', value: 'Habe ich Überblick über Einnahmen, Ausgaben und Sparquote?' },
        ],
      };
    },
  },
];

const CALC_BY_NAME = Object.fromEntries(CALCS.map((c) => [c.name, c]));

/* -------------------------------------------------------------------------- */
/* Helfer                                                                      */
/* -------------------------------------------------------------------------- */

/** Wandelt deutsche Eingaben ("1.000,50") in eine Zahl um. */
function parseAmount(str) {
  let s = String(str ?? '').trim().replace(/\s/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function resultEmbed(calc, result) {
  const fields = [...result.fields];
  if (calc.assumptions) fields.push({ name: '📋 Annahmen', value: calc.assumptions });
  fields.push({ name: '⚠️ Wichtiger Hinweis', value: DISCLAIMER });
  return embed({ title: `${calc.emoji} ${calc.label}`, color: theme.primary, fields });
}

async function trackUsage(client, guildId, userId, tool) {
  try {
    await client.db.prepare('INSERT INTO tool_usage (guild_id, user_id, tool, created_at) VALUES (?,?,?,?)').run(guildId, userId, tool, Date.now());
  } catch {
    /* Nutzungserfassung darf den Ablauf nicht stören */
  }
  try {
    await increment(client.db, guildId, `tool_${tool}`);
  } catch {
    /* Analytics optional */
  }
}

function safeReply(interaction, embedBuilder) {
  const data = { embeds: [embedBuilder], flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(data).catch(() => {});
  return interaction.reply(data).catch(() => {});
}

/** Passende Ausgabe der Ergebnis-Embeds (ephemeral). */
async function replyResult(interaction, calc, v, client) {
  const result = calc.compute(v);
  await trackUsage(client, interaction.guildId, interaction.user.id, calc.name);
  return interaction.reply({ embeds: [resultEmbed(calc, result)], flags: MessageFlags.Ephemeral });
}

/** Baut die Modal-Inputs eines Rechners (max. 5 Felder). */
function buildModal(calc) {
  const modal = new ModalBuilder().setCustomId(`calc_modal:${calc.name}`).setTitle(truncate(calc.label, 45));
  for (const f of calc.modal) {
    const input = new TextInputBuilder()
      .setCustomId(f.id)
      .setLabel(truncate(f.label, 45))
      .setStyle(TextInputStyle.Short)
      .setRequired(f.required !== false);
    if (f.placeholder) input.setPlaceholder(f.placeholder);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
  }
  return modal;
}

/** Erstellt das Slash-Command-Datenobjekt inkl. aller Subcommands. */
function buildCommandData() {
  const builder = new SlashCommandBuilder()
    .setName('rechner')
    .setDescription('Interaktive Finanzrechner – Bildungsangebot, keine Beratung (Schätzungen)');

  for (const calc of CALCS) {
    builder.addSubcommand((s) => {
      s.setName(calc.name).setDescription(truncate(calc.description, 100));
      for (const o of calc.options) {
        s.addNumberOption((opt) =>
          opt
            .setName(o.name)
            .setDescription(truncate(o.desc, 100))
            .setRequired(o.required !== false)
            .setMinValue(o.min ?? 0)
            .setMaxValue(o.max ?? 1e12)
        );
      }
      return s;
    });
  }

  builder.addSubcommand((s) => s.setName('panel').setDescription('Panel mit Rechner-Buttons posten (Team)'));
  return builder;
}

/* -------------------------------------------------------------------------- */
/* Commands                                                                    */
/* -------------------------------------------------------------------------- */

const rechnerCommand = {
  data: buildCommandData(),
  async execute(client, interaction) {
    try {
      const sub = interaction.options.getSubcommand();

      if (sub === 'panel') {
        return handlePanel(client, interaction);
      }

      const calc = CALC_BY_NAME[sub];
      if (!calc) {
        return safeReply(interaction, error('Unbekannter Rechner.'));
      }

      const v = {};
      for (const o of calc.options) {
        v[o.name] = interaction.options.getNumber(o.name) ?? 0;
      }
      return await replyResult(interaction, calc, v, client);
    } catch (err) {
      client.logger?.error?.(`/rechner Fehler: ${err.message}`);
      return safeReply(interaction, error('Die Berechnung ist fehlgeschlagen.'));
    }
  },
};

/** Panel-Erstellung (Team). */
async function handlePanel(client, interaction) {
  if (!hasAdminPermission(interaction.member)) {
    return interaction.reply({ embeds: [denyEmbed(client)], flags: MessageFlags.Ephemeral });
  }

  let target = interaction.channel;
  const categoryId = client.config.get(interaction.guildId, MODULE, 'category');
  if (categoryId && interaction.guild) {
    const inCategory = interaction.guild.channels.cache.find(
      (c) => c.parentId === categoryId && c.type === ChannelType.GuildText
    );
    if (inCategory) target = inCategory;
  }

  const buttonsList = CALCS.map((c) =>
    new ButtonBuilder().setCustomId(`calc_tool:${c.name}`).setLabel(truncate(c.short, 80)).setStyle(ButtonStyle.Secondary)
  );
  const rows = [];
  for (let i = 0; i < buttonsList.length; i += 5) {
    rows.push(new ActionRowBuilder().addComponents(...buttonsList.slice(i, i + 5)));
  }

  const panelEmbed = embed({
    title: '🧮 WEITBLICK Finanzrechner',
    description:
      'Wähle unten einen Rechner aus. Klicke auf einen Button und fülle das Formular aus.\n\n' +
      'Alle Ergebnisse sind **unverbindliche, bildungsorientierte Schätzungen – keine individuelle Finanzberatung**.',
    color: theme.primary,
    fields: [
      { name: 'Enthaltene Rechner', value: CALCS.map((c) => `${c.emoji} ${c.label}`).join('\n').slice(0, 1020) },
    ],
  });

  try {
    await target.send({ embeds: [panelEmbed], components: rows });
  } catch {
    return interaction.reply({ embeds: [error('Das Panel konnte nicht gesendet werden (fehlende Rechte?).')], flags: MessageFlags.Ephemeral });
  }

  return interaction.reply({
    embeds: [success(`Das Rechner-Panel wurde in <#${target.id}> gepostet.`)],
    flags: MessageFlags.Ephemeral,
  });
}

/* -------------------------------------------------------------------------- */
/* Buttons & Modals                                                            */
/* -------------------------------------------------------------------------- */

const buttons = [
  {
    customId: 'calc_tool',
    async execute(client, interaction) {
      try {
        const [, name] = interaction.customId.split(':');
        const calc = CALC_BY_NAME[name];
        if (!calc) {
          return interaction.reply({ embeds: [error('Unbekannter Rechner.')], flags: MessageFlags.Ephemeral });
        }

        if (calc.noInput) {
          return await replyResult(interaction, calc, {}, client);
        }

        if (Array.isArray(calc.modal) && calc.modal.length > 0) {
          return interaction.showModal(buildModal(calc));
        }

        return interaction.reply({
          embeds: [
            info(`Dieser Rechner hat zu viele Eingaben für ein Formular. Bitte nutze \`/rechner ${calc.name}\` mit den Optionen.`),
          ],
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        client.logger?.error?.(`calc_tool Fehler: ${err.message}`);
        return safeReply(interaction, error('Der Rechner konnte nicht geöffnet werden.'));
      }
    },
  },
];

const modals = [
  {
    customId: 'calc_modal',
    async execute(client, interaction) {
      try {
        const [, name] = interaction.customId.split(':');
        const calc = CALC_BY_NAME[name];
        if (!calc) {
          return interaction.reply({ embeds: [error('Unbekannter Rechner.')], flags: MessageFlags.Ephemeral });
        }

        const v = {};
        for (const f of calc.modal) {
          const raw = interaction.fields.getTextInputValue(f.id);
          if (f.required === false && String(raw ?? '').trim() === '') {
            v[f.id] = 0;
            continue;
          }
          const n = parseAmount(raw);
          if (!Number.isFinite(n) || n < 0) {
            return interaction.reply({
              embeds: [error(`Bitte für „${f.label}“ eine gültige positive Zahl eingeben.`)],
              flags: MessageFlags.Ephemeral,
            });
          }
          v[f.id] = n;
        }

        return await replyResult(interaction, calc, v, client);
      } catch (err) {
        client.logger?.error?.(`calc_modal Fehler: ${err.message}`);
        return safeReply(interaction, error('Die Berechnung ist fehlgeschlagen.'));
      }
    },
  },
];

module.exports = {
  name: MODULE,
  commands: [rechnerCommand],
  buttons,
  selects: [],
  modals,
  events: [],
};
