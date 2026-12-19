'use strict';

/**
 * Redaktionell geprüfte Wissensdatenbank für den WEITBLICK.Group Bildungsbot.
 *
 * WICHTIG: Alle Inhalte dienen ausschließlich der allgemeinen Finanzbildung.
 * Es handelt sich ausdrücklich NICHT um individuelle Anlage- oder Finanzberatung.
 * Die Erklärungen sind neutral gehalten und sollen zum eigenständigen Denken anregen.
 */

/** Multiple-Choice-Fragen. Jede Frage besitzt genau vier Antworten. */
const questions = [
  {
    id: 'q001',
    category: 'inflation',
    question: 'Was beschreibt der Begriff Inflation?',
    answers: [
      'Ein allgemeiner und anhaltender Anstieg des Preisniveaus',
      'Ein Anstieg der Aktienkurse',
      'Ein Rückgang der Steuereinnahmen',
      'Ein Anstieg der Sparzinsen',
    ],
    correct: 0,
    explanation:
      'Inflation bezeichnet den allgemeinen Anstieg des Preisniveaus, durch den Geld an Kaufkraft verliert. Waren und Dienstleistungen werden im Durchschnitt teurer. Steigende Aktienkurse allein sind keine Inflation.',
  },
  {
    id: 'q002',
    category: 'inflation',
    question: 'Wie viel Kaufkraft verliert ein unverzinster Geldbetrag bei 2 % Inflation pro Jahr nach rund 10 Jahren ungefähr?',
    answers: ['Etwa 20 %', 'Etwa 2 %', 'Etwa 5 %', 'Etwa 50 %'],
    correct: 0,
    explanation:
      'Bei 2 % Inflation pro Jahr sinkt die Kaufkraft nach 10 Jahren auf etwa 82 % – also rund 18 %. Vereinfacht spricht man von etwa 20 % Kaufkraftverlust. Ohne Verzinsung kann das Ersparte weniger kaufen.',
  },
  {
    id: 'q003',
    category: 'inflation',
    question: 'Was bezeichnet man als reale Rendite?',
    answers: [
      'Die Rendite nach Abzug der Inflation',
      'Die Rendite vor Abzug aller Kosten',
      'Die Rendite, die der Staat garantiert',
      'Die Rendite eines Tagesgeldkontos',
    ],
    correct: 0,
    explanation:
      'Die reale Rendite berücksichtigt die Inflation und zeigt den tatsächlichen Kaufkraftzuwachs. Liegt die nominale Rendite unter der Inflationsrate, ist die reale Rendite negativ. Sie ist aussagekräftiger als die reine Nominalrendite.',
  },
  {
    id: 'q004',
    category: 'zinseszins',
    question: 'Was versteht man unter dem Zinseszinseffekt?',
    answers: [
      'Zinsen werden ebenfalls verzinst, sodass das Kapital beschleunigt wächst',
      'Man zahlt Zinsen doppelt an die Bank zurück',
      'Zinsen werden nur einmal im Jahr ausgezahlt',
      'Steuern werden auf Zinsen doppelt erhoben',
    ],
    correct: 0,
    explanation:
      'Beim Zinseszins werden die bereits erhaltenen Zinsen in der nächsten Periode mitverzinst. Dadurch wächst das Kapital nicht linear, sondern beschleunigt. Je länger die Anlagedauer, desto stärker wirkt dieser Effekt.',
  },
  {
    id: 'q005',
    category: 'zinseszins',
    question: 'Was besagt die Faustregel 72er-Regel?',
    answers: [
      'Sie schätzt die Jahre bis zur Verdopplung des Kapitals (72 geteilt durch Zinssatz)',
      'Sie gibt an, wie viel Steuern auf Zinsen fällig werden',
      'Sie beschreibt die Inflation nach 72 Monaten',
      'Sie berechnet den maximalen Kreditrahmen',
    ],
    correct: 0,
    explanation:
      'Nach der 72er-Regel teilt man 72 durch die jährliche Rendite in Prozent und erhält ungefähr die Jahre bis zur Verdopplung des Kapitals. Bei 6 % wären das etwa 12 Jahre. Es ist nur eine grobe Faustformel.',
  },
  {
    id: 'q006',
    category: 'zinseszins',
    question: 'Was passiert, wenn man bei einem Kredit die fälligen Zinsen nicht zahlt?',
    answers: [
      'Die nicht gezahlten Zinsen erhöhen die Schuld und werden künftig mitverzinst',
      'Die Schuld bleibt immer gleich',
      'Die Bank erlässt automatisch die Zinsen',
      'Es entstehen keine weiteren Kosten',
    ],
    correct: 0,
    explanation:
      'Bei Krediten wirkt der Zinseszinseffekt zu Lasten des Schuldners: Nicht gezahlte Zinsen erhöhen die Restschuld und werden künftig mitverzinst. Dadurch kann die Schuld schnell wachsen. Deshalb sollte man Tilgung und Zinsen stets einhalten.',
  },
  {
    id: 'q007',
    category: 'zinseszins',
    question: 'Was bedeutet der nominale Zinssatz?',
    answers: [
      'Der angegebene Zinssatz vor Berücksichtigung von Gebühren und Inflation',
      'Die Rendite nach Steuern',
      'Der reale Gewinn nach Inflation',
      'Die Summe aller erhaltenen Zinsen',
    ],
    correct: 0,
    explanation:
      'Der nominale Zinssatz ist der angegebene Wert, mit dem die Bank rechnet, also vor Steuern, Gebühren und Inflation. Der reale Zinssatz berücksichtigt dagegen die Inflation. Beide können deutlich auseinanderliegen.',
  },
  {
    id: 'q008',
    category: 'etf',
    question: 'Was ist ein ETF?',
    answers: [
      'Ein börsengehandelter Fonds, der meist einen Index nachbildet',
      'Eine einzelne Aktie eines Unternehmens',
      'Ein staatliches Sparbuch',
      'Eine private Rentenversicherung',
    ],
    correct: 0,
    explanation:
      'ETF steht für Exchange Traded Fund, also einen börsengehandelten Fonds. Viele ETFs bilden einen Index wie den MSCI World nach. Dadurch investiert man breit gestreut zu meist niedrigen Kosten.',
  },
  {
    id: 'q009',
    category: 'etf',
    question: 'Wofür steht die Abkürzung TER bei einem ETF?',
    answers: [
      'Für die jährlichen Gesamtkosten des Fonds im Verhältnis zum Vermögen',
      'Für den garantierten jährlichen Gewinn',
      'Für die Anzahl der enthaltenen Aktien',
      'Für die maximale Laufzeit des Fonds',
    ],
    correct: 0,
    explanation:
      'TER steht für Total Expense Ratio und gibt die laufenden jährlichen Kosten eines Fonds als Prozentsatz an. Eine niedrige TER bedeutet, dass weniger Kosten vom Vermögen abgezogen werden. Sie sagt aber nichts über die Rendite aus.',
  },
  {
    id: 'q010',
    category: 'etf',
    question: 'Warum gilt eine breite Streuung (Diversifikation) als wichtig?',
    answers: [
      'Sie verteilt das Risiko auf viele Anlagen und mindert das Einzelrisiko',
      'Sie garantiert eine höhere Rendite als jede Einzelaktie',
      'Sie schließt Verluste vollständig aus',
      'Sie ist nur bei Immobilien sinnvoll',
    ],
    correct: 0,
    explanation:
      'Durch Diversifikation verteilt man sein Geld über viele Anlagen oder Branchen. Fällt ein einzelner Wert aus, wirkt sich das weniger stark aus. Verluste kann sie nicht garantieren vermeiden, aber das Klumpenrisiko senken.',
  },
  {
    id: 'q011',
    category: 'etf',
    question: 'Was versteht man unter einem thesaurierenden ETF?',
    answers: [
      'Einen Fonds, der Ausschüttungen automatisch wieder anlegt',
      'Einen Fonds, der keine Erträge erwirtschaftet',
      'Einen Fonds, bei dem nur ein Kunde investieren darf',
      'Einen Fonds, der nur in Anleihen investiert',
    ],
    correct: 0,
    explanation:
      'Ein thesaurierender ETF behält die Erträge im Fonds und reinvestiert sie automatisch. Dadurch wächst das Fondsvermögen ohne zusätzliche Gebühren für manuelles Wiederanlegen. Ein ausschüttender ETF zahlt Erträge dagegen an Anleger aus.',
  },
  {
    id: 'q012',
    category: 'aktien',
    question: 'Was erwirbt man beim Kauf einer Aktie?',
    answers: [
      'Einen Anteil am Eigenkapital eines Unternehmens',
      'Einen Anspruch auf feste Zinsen',
      'Ein Darlehen an den Staat',
      'Ein Recht auf eine Immobilie',
    ],
    correct: 0,
    explanation:
      'Eine Aktie verbrieft einen Anteil am Eigenkapital eines Unternehmens. Aktionäre sind Miteigentümer und partizipieren an Kursgewinnen und Dividenden. Sie tragen aber auch das unternehmerische Risiko bis hin zum Totalverlust.',
  },
  {
    id: 'q013',
    category: 'aktien',
    question: 'Was ist eine Dividende?',
    answers: [
      'Ein Teil des Gewinns, den ein Unternehmen an Aktionäre ausschüttet',
      'Eine Gebühr für den Aktienkauf',
      'Ein staatlicher Zuschuss zum Aktienkauf',
      'Der Kursgewinn einer Aktie an der Börse',
    ],
    correct: 0,
    explanation:
      'Die Dividende ist ein Teil des Gewinns, den Unternehmen an ihre Aktionäre ausschütten. Nicht jedes Unternehmen zahlt eine Dividende. Der Kursgewinn entsteht dagegen durch gestiegene Aktienkurse und ist etwas anderes.',
  },
  {
    id: 'q014',
    category: 'aktien',
    question: 'Was bedeutet es, wenn ein Aktienkurs als volatil bezeichnet wird?',
    answers: [
      'Der Kurs schwankt über die Zeit stark',
      'Der Kurs steigt garantiert kontinuierlich',
      'Der Kurs ist staatlich festgelegt',
      'Der Kurs ändert sich nie',
    ],
    correct: 0,
    explanation:
      'Volatilität beschreibt die Stärke der Kursschwankungen. Ein volatiler Titel steigt und fällt innerhalb kurzer Zeit stark. Höhere Volatilität ist meist mit höherem Risiko verbunden.',
  },
  {
    id: 'q015',
    category: 'aktien',
    question: 'Was ist ein Aktien-Rückkaufprogramm?',
    answers: [
      'Ein Unternehmen kauft eigene Aktien zurück, was den Kurs beeinflussen kann',
      'Aktionäre kaufen zusätzlich Aktien der Konkurrenz',
      'Der Staat kauft Unternehmensanteile auf',
      'Aktien werden zwangsweise eingezogen und wertlos',
    ],
    correct: 0,
    explanation:
      'Bei einem Rückkaufprogramm erwirbt ein Unternehmen eigene Aktien am Markt. Dadurch sinkt die Zahl der ausstehenden Aktien, was den Gewinn je Aktie erhöhen kann. Der Kurs wird dadurch aber nicht garantiert gesteigert.',
  },
  {
    id: 'q016',
    category: 'immobilien',
    question: 'Was zählt üblicherweise zu den Kaufnebenkosten beim Immobilienerwerb?',
    answers: [
      'Grunderwerbsteuer, Notar- und Grundbuchkosten sowie ggf. Maklergebühr',
      'Nur der Kaufpreis der Immobilie',
      'Ausschließlich die monatliche Miete',
      'Nur die Instandhaltungskosten',
    ],
    correct: 0,
    explanation:
      'Beim Immobilienkauf fallen neben dem Kaufpreis Nebenkosten an, etwa Grunderwerbsteuer, Notar- und Grundbuchkosten und eventuell eine Maklergebühr. Diese betragen oft mehrere Prozent des Kaufpreises. Sie sind bei der Finanzierung einzuplanen.',
  },
  {
    id: 'q017',
    category: 'immobilien',
    question: 'Was bedeutet der Begriff Beleihungswert bei Immobilien?',
    answers: [
      'Der Wert der Immobilie, den eine Bank zur Kreditvergabe heranzieht',
      'Der Mietpreis pro Quadratmeter',
      'Die Höhe der Nebenkosten',
      'Die jährliche Wertsteigerung',
    ],
    correct: 0,
    explanation:
      'Der Beleihungswert ist ein vorsichtig ermittelter Immobilienwert, den Banken zur Sicherung eines Kredits heranziehen. Er liegt meist unter dem aktuellen Marktwert. Davon hängt ab, wie viel Kredit eine Bank vergibt.',
  },
  {
    id: 'q018',
    category: 'immobilien',
    question: 'Was ist ein offener Immobilienfonds?',
    answers: [
      'Ein Fonds, in den Anleger investieren und der in mehrere Immobilien streut',
      'Eine einzelne Immobilie im Alleineigentum',
      'Ein staatliches Förderprogramm',
      'Ein Darlehen für Hauskäufer',
    ],
    correct: 0,
    explanation:
      'Ein Immobilienfonds bündelt Geld vieler Anleger und investiert es in mehrere Immobilien. Dadurch streut man das Risiko über verschiedene Objekte. Man erwirbt Anteile am Fonds, nicht an einer einzelnen Immobilie.',
  },
  {
    id: 'q019',
    category: 'immobilien',
    question: 'Was ist die Mietrendite einer Immobilie?',
    answers: [
      'Das Verhältnis der jährlichen Mieteinnahmen zum Kaufpreis',
      'Die Höhe der monatlichen Nebenkosten',
      'Die Steuer auf Mieteinnahmen',
      'Der Wertverlust einer Immobilie',
    ],
    correct: 0,
    explanation:
      'Die Mietrendite setzt die jährlichen Mieteinnahmen ins Verhältnis zum Kaufpreis. Sie zeigt grob, wie rentabel eine Immobilie als Kapitalanlage ist. Kaufnebenkosten und Bewirtschaftungskosten sollten dabei bedacht werden.',
  },
  {
    id: 'q020',
    category: 'altersvorsorge',
    question: 'Was kennzeichnet die gesetzliche Rentenversicherung in Deutschland im Kern?',
    answers: [
      'Sie basiert überwiegend auf einem Umlageverfahren',
      'Sie ist eine reine private Kapitalanlage',
      'Sie garantiert eine feste Rendite',
      'Sie wird ausschließlich von Arbeitgebern finanziert',
    ],
    correct: 0,
    explanation:
      'Die gesetzliche Rentenversicherung funktioniert überwiegend nach dem Umlageverfahren: Die Beiträge der Erwerbstätigen finanzieren die laufenden Renten. Anders als bei der privaten Kapitalanlage wird kein individuelles Kapital angespart. Eine breite Absicherung im Alter ist daher oft sinnvoll.',
  },
  {
    id: 'q021',
    category: 'altersvorsorge',
    question: 'Warum ist der frühe Beginn der Altersvorsorge vorteilhaft?',
    answers: [
      'Wegen des Zinseszinseffekts über einen langen Zeitraum',
      'Weil danach keine Beiträge mehr nötig sind',
      'Weil das Risiko dann automatisch null ist',
      'Weil die Inflation dann sinkt',
    ],
    correct: 0,
    explanation:
      'Je früher man mit dem Sparen beginnt, desto länger kann der Zinseszins wirken. Schon kleine, regelmäßige Beträge können über Jahrzehnte beträchtlich wachsen. Eine spätere Aufnahme erfordert meist deutlich höhere Beiträge für dasselbe Ziel.',
  },
  {
    id: 'q022',
    category: 'altersvorsorge',
    question: 'Was ist eine betriebliche Altersvorsorge (bAV)?',
    answers: [
      'Eine vom Arbeitgeber unterstützte Form der Altersvorsorge über Entgeltumwandlung',
      'Ein privates Wertpapierdepot ohne Bezug zum Arbeitgeber',
      'Eine staatliche Steuer, die an das Finanzamt geht',
      'Ein Kredit für Rentner',
    ],
    correct: 0,
    explanation:
      'Bei der betrieblichen Altersvorsorge wandeln Beschäftigte einen Teil ihres Bruttolohns in Vorsorgebeiträge um (Entgeltumwandlung). Der Arbeitgeber beteiligt sich häufig. Die Details hängen vom Durchführungsweg ab und sollten individuell geprüft werden.',
  },
  {
    id: 'q023',
    category: 'altersvorsorge',
    question: 'Warum reicht die gesetzliche Rente allein oft nicht aus?',
    answers: [
      'Weil das Rentenniveau im Verhältnis zum letzten Einkommen meist niedriger ist',
      'Weil die gesetzliche Rente nur Firmeninhabern zusteht',
      'Weil die Rente automatisch in Aktien angelegt wird',
      'Weil Rentner keine Nebenkosten haben',
    ],
    correct: 0,
    explanation:
      'Die gesetzliche Rente liegt häufig unter dem letzten Erwerbseinkommen. Ein Teil des Lebensstandards muss daher anderweitig abgesichert werden. Deshalb empfehlen viele Finanzexperten eine zusätzliche Vorsorge.',
  },
  {
    id: 'q024',
    category: 'versicherung',
    question: 'Wogegen schützt eine private Haftpflichtversicherung?',
    answers: [
      'Vor Schadenersatzansprüchen, wenn man anderen einen Schaden zufügt',
      'Vor dem Verlust des eigenen Einkommens',
      'Vor der Versteuerung von Kapitalerträgen',
      'Vor einem Kurseinbruch an der Börse',
    ],
    correct: 0,
    explanation:
      'Die private Haftpflichtversicherung übernimmt Schäden, die man Dritten zufügt, bis zur vereinbarten Deckungssumme. Sie gilt als eine der wichtigsten Absicherungen im Alltag. Einkommensverluste deckt sie hingegen nicht ab.',
  },
  {
    id: 'q025',
    category: 'versicherung',
    question: 'Worin unterscheiden sich Hausrat- und Gebäudeversicherung?',
    answers: [
      'Die Hausratversicherung deckt bewegliches Eigentum, die Gebäudeversicherung das Gebäude selbst',
      'Beide decken ausschließlich das Grundstück ab',
      'Die Gebäudeversicherung deckt nur den Inhalt der Wohnung',
      'Es gibt keinen Unterschied',
    ],
    correct: 0,
    explanation:
      'Die Hausratversicherung schützt bewegliche Gegenstände wie Möbel, Elektronik und Kleidung. Die Gebäudeversicherung betrifft das Gebäude selbst, etwa bei Feuer oder Leitungswasser. Wer zur Miete wohnt, benötigt meist nur die Hausratversicherung.',
  },
  {
    id: 'q026',
    category: 'versicherung',
    question: 'Warum ist eine Berufsunfähigkeitsversicherung für viele Erwerbstätige relevant?',
    answers: [
      'Weil sie das Einkommen absichert, wenn man den Beruf dauerhaft nicht mehr ausüben kann',
      'Weil sie Verluste am Aktienmarkt abdeckt',
      'Weil sie die Inflationsrate senkt',
      'Weil sie gesetzlich verpflichtend ist',
    ],
    correct: 0,
    explanation:
      'Eine Berufsunfähigkeitsversicherung sichert das Einkommen bei dauerhafter Berufsunfähigkeit ab. Das ist ein zentrales Risiko, da die gesetzliche Absicherung oft nicht ausreicht. Sie ist nicht gesetzlich verpflichtend, für viele aber sinnvoll.',
  },
  {
    id: 'q027',
    category: 'versicherung',
    question: 'Was ist eine Selbstbeteiligung in einer Versicherung?',
    answers: [
      'Ein Betrag, den man bei einem Schaden selbst trägt',
      'Die monatliche Versicherungsprämie',
      'Der maximale Versicherungsschutz',
      'Eine Gebühr für den Vertragsabschluss',
    ],
    correct: 0,
    explanation:
      'Eine Selbstbeteiligung ist der Anteil eines Schadens, den die oder der Versicherte selbst zahlt. Höhere Selbstbeteiligungen senken meist den Beitrag. Im Schadensfall muss man den vereinbarten Betrag selbst tragen.',
  },
  {
    id: 'q028',
    category: 'budget',
    question: 'Was empfiehlt die gängige 50-30-20-Regel zur Aufteilung des Nettoeinkommens?',
    answers: [
      '50 % Bedarf, 30 % Wünsche, 20 % Sparen',
      '50 % Sparen, 30 % Bedarf, 20 % Wünsche',
      '50 % Freizeit, 30 % Miete, 20 % Auto',
      '50 % Aktien, 30 % Anleihen, 20 % Gold',
    ],
    correct: 0,
    explanation:
      'Die 50-30-20-Regel schlägt vor, das Nettoeinkommen etwa so aufzuteilen: 50 % für Grundbedürfnisse, 30 % für Wünsche und 20 % zum Sparen oder Investieren. Sie ist eine Orientierung, keine feste Vorschrift. Individuelle Verhältnisse können abweichen.',
  },
  {
    id: 'q029',
    category: 'budget',
    question: 'Was ist ein Haushaltsplan?',
    answers: [
      'Eine Übersicht der Einnahmen und Ausgaben über einen Zeitraum',
      'Eine Steuererklärung für Immobilienbesitzer',
      'Ein Kredit zur Finanzierung eines Hauses',
      'Eine Versicherung für Hausbesitzer',
    ],
    correct: 0,
    explanation:
      'Ein Haushaltsplan stellt Einnahmen und Ausgaben eines Zeitraums gegenüber. Er hilft, den Überblick zu behalten und Sparpotenziale zu erkennen. So lassen sich Ausgaben leichter an persönliche Ziele anpassen.',
  },
  {
    id: 'q030',
    category: 'budget',
    question: 'Warum ist ein Notgroschen empfehlenswert?',
    answers: [
      'Er deckt unerwartete Ausgaben, ohne dass man Anlagen verkaufen oder Schulden machen muss',
      'Er garantiert eine höhere Rendite als Aktien',
      'Er senkt automatisch die Steuerlast',
      'Er ist gesetzlich vorgeschrieben',
    ],
    correct: 0,
    explanation:
      'Ein Notgroschen auf einem leicht verfügbaren Konto deckt plötzliche Ausgaben ab, etwa Reparaturen oder Einkommensausfälle. Dadurch muss man sein langfristiges Vermögen nicht in einem ungünstigen Moment verkaufen. Oft wird die drei- bis sechsmonatige Ausgabensumme genannt.',
  },
  {
    id: 'q031',
    category: 'budget',
    question: 'Worin unterscheiden sich Brutto- und Nettoeinkommen?',
    answers: [
      'Brutto ist das Einkommen vor, Netto nach Abzug von Steuern und Sozialabgaben',
      'Netto ist das Einkommen vor Abzügen',
      'Brutto und Netto sind identisch',
      'Brutto bezeichnet nur Einkünfte aus Kapitalanlagen',
    ],
    correct: 0,
    explanation:
      'Das Bruttoeinkommen ist der Betrag vor Abzug von Steuern und Sozialabgaben. Das Nettoeinkommen ist der Betrag, der nach diesen Abzügen tatsächlich ausgezahlt wird. Für die private Budgetplanung ist meist das Nettoeinkommen entscheidend.',
  },
  {
    id: 'q032',
    category: 'basiswissen',
    question: 'Was bedeutet der Begriff Rendite?',
    answers: [
      'Den Gewinn einer Geldanlage im Verhältnis zum eingesetzten Kapital, meist pro Jahr',
      'Die Summe aller Gebühren einer Versicherung',
      'Den festen Zinssatz eines Girokontos',
      'Die Höhe der Einkommensteuer',
    ],
    correct: 0,
    explanation:
      'Die Rendite beschreibt den Ertrag einer Anlage in Prozent des eingesetzten Kapitals, oft auf ein Jahr bezogen. Sie berücksichtigt anders als ein einfacher Zinssatz auch Kursgewinne und Kosten. Vergangene Renditen sind keine Garantie für die Zukunft.',
  },
  {
    id: 'q033',
    category: 'basiswissen',
    question: 'Worin liegt der Unterschied zwischen Sparen und Investieren?',
    answers: [
      'Sparen legt Geld sicher zurück, Investieren setzt es mit Chance auf Rendite, aber auch Risiko ein',
      'Sparen und Investieren sind dasselbe',
      'Sparen ist riskanter als Investieren',
      'Investieren ist gesetzlich verboten',
    ],
    correct: 0,
    explanation:
      'Sparen bedeutet meist, Geld sicher und kurzfristig zurückzulegen, etwa für den Notgroschen. Investieren heißt, Geld langfristig mit Chance auf Wertsteigerung einzusetzen, verbunden mit Risiko. Beide Zwecke lassen sich sinnvoll kombinieren.',
  },
  {
    id: 'q034',
    category: 'basiswissen',
    question: 'Was ist eine Anleihe?',
    answers: [
      'Ein Wertpapier, bei dem man einem Emittenten Geld leiht und Zinsen erhält',
      'Eine Beteiligung am Eigenkapital eines Unternehmens',
      'Eine Form der Immobilienfinanzierung',
      'Ein staatliches Sparprogramm für Kinder',
    ],
    correct: 0,
    explanation:
      'Bei einer Anleihe leiht man dem Herausgeber (z. B. einem Staat oder Unternehmen) Geld und erhält dafür Zinsen. Am Ende der Laufzeit wird in der Regel der Nennbetrag zurückgezahlt, sofern der Emittent zahlt. Anders als Aktionäre ist man Gläubiger, nicht Miteigentümer.',
  },
  {
    id: 'q035',
    category: 'basiswissen',
    question: 'Was ist ein Index wie der DAX?',
    answers: [
      'Ein Kennwert, der die Entwicklung ausgewählter Aktien zusammenfasst',
      'Eine einzelne Aktie mit besonders hohem Kurs',
      'Eine staatliche Anleihe',
      'Ein festgelegter Zinssatz',
    ],
    correct: 0,
    explanation:
      'Ein Aktienindex fasst die Entwicklung mehrerer ausgewählter Aktien zu einer Kennzahl zusammen. Der DAX etwa bildet die Wertentwicklung großer deutscher Unternehmen ab. Anlegern dient ein Index als Orientierung und als Grundlage für Indexfonds.',
  },
  {
    id: 'q036',
    category: 'basiswissen',
    question: 'Was bedeutet Risikostreuung bei der Geldanlage?',
    answers: [
      'Das Verteilen des Kapitals auf verschiedene Anlagen, um Risiken zu verringern',
      'Das Anlegen des gesamten Geldes in einer einzigen Aktie',
      'Das kurzfristige Handeln mit Kursen',
      'Das Verzichten auf jede Geldanlage',
    ],
    correct: 0,
    explanation:
      'Risikostreuung bedeutet, Kapital auf verschiedene Anlagen, Branchen oder Regionen zu verteilen. Ein Ausfall eines einzelnen Werts fällt dann weniger ins Gewicht. Sie ersetzt keine Anlageberatung, senkt aber das Klumpenrisiko.',
  },
];

/** Schätzfragen: erwartetes Ergebnis mit prozentualer Toleranz. */
const estimation = [
  {
    id: 'e001',
    question: 'Wie hoch war die durchschnittliche Inflationsrate in Deutschland über die letzten rund 20 Jahre etwa?',
    answer: 2,
    unit: '% pro Jahr',
    tolerancePct: 30,
  },
  {
    id: 'e002',
    question: 'Wie viel Euro geben private Haushalte in Deutschland durchschnittlich pro Monat für Lebensmittel aus (grobe Schätzung)?',
    answer: 400,
    unit: 'Euro',
    tolerancePct: 35,
  },
  {
    id: 'e003',
    question: 'Wie hoch ist der Beitragssatz zur gesetzlichen Rentenversicherung in Deutschland in Prozent etwa?',
    answer: 18.6,
    unit: '%',
    tolerancePct: 15,
  },
  {
    id: 'e004',
    question: 'Nach wie vielen Jahren verdoppelt sich Kapital ungefähr bei 4 % Rendite pro Jahr?',
    answer: 18,
    unit: 'Jahre',
    tolerancePct: 25,
  },
  {
    id: 'e005',
    question: 'Wie hoch ist die Grunderwerbsteuer in den meisten Bundesländern in Prozent etwa (Durchschnitt)?',
    answer: 5,
    unit: '%',
    tolerancePct: 40,
  },
  {
    id: 'e006',
    question: 'Wie viel Prozent des Nettoeinkommens empfehlen Finanzfachleute grob für das Wohnen einzuplanen?',
    answer: 30,
    unit: '%',
    tolerancePct: 30,
  },
];

/** Wahr-oder-Falsch-Aussagen. */
const truefalse = [
  {
    id: 't001',
    statement: 'Steigende Inflation verringert die Kaufkraft des Geldes.',
    correct: true,
    explanation:
      'Richtig: Wenn das Preisniveau steigt, kann man sich für denselben Geldbetrag weniger kaufen. Die Kaufkraft sinkt also. Das zeigt den Wert einer Anlage, die über der Inflationsrate liegt.',
  },
  {
    id: 't002',
    statement: 'Eine höhere Rendite ist immer ohne Risiko möglich.',
    correct: false,
    explanation:
      'Falsch: Höhere erwartete Renditen gehen in der Regel mit höherem Risiko und stärkeren Schwankungen einher. Eine risikofreie hohe Rendite gibt es praktisch nicht. Vorsicht bei Versprechen dieser Art.',
  },
  {
    id: 't003',
    statement: 'Beim Zinseszins werden Zinsen in späteren Perioden mitverzinst.',
    correct: true,
    explanation:
      'Richtig: Beim Zinseszins werden bereits gutgeschriebene Zinsen künftig mitverzinst. Dadurch beschleunigt sich das Wachstum über die Zeit. Das ist ein Kernprinzip langfristigen Sparens.',
  },
  {
    id: 't004',
    statement: 'Eine einzelne Aktie ist weniger riskant als ein breit gestreuter Fonds.',
    correct: false,
    explanation:
      'Falsch: Eine einzelne Aktie ist meist riskanter, weil alles von einem Unternehmen abhängt. Ein breit gestreuter Fonds verteilt das Risiko auf viele Werte. Diversifikation senkt das Klumpenrisiko.',
  },
  {
    id: 't005',
    statement: 'Ein Notgroschen sollte kurzfristig verfügbar sein.',
    correct: true,
    explanation:
      'Richtig: Der Notgroschen soll unerwartete Ausgaben abdecken und daher schnell verfügbar sein. Er gehört deshalb auf ein leicht zugängliches Konto. Kursrisiken wären hier kontraproduktiv.',
  },
  {
    id: 't006',
    statement: 'Vergangene Wertentwicklungen garantieren künftige Renditen.',
    correct: false,
    explanation:
      'Falsch: Aus historischen Ergebnissen lässt sich keine garantierte Zukunft ableiten. Märkte können sich anders entwickeln als in der Vergangenheit. Jede Anlage ist mit Unsicherheit verbunden.',
  },
  {
    id: 't007',
    statement: 'Anleihen machen Anleger zu Gläubigern, nicht zu Miteigentümern.',
    correct: true,
    explanation:
      'Richtig: Wer eine Anleihe kauft, leiht Geld und wird Gläubiger. Im Gegensatz zur Aktie erwirbt man kein Eigentum am Unternehmen. Die Rückzahlung hängt von der Zahlungsfähigkeit des Emittenten ab.',
  },
  {
    id: 't008',
    statement: 'Die gesetzliche Rente in Deutschland beruht überwiegend auf einem Kapitalstockverfahren.',
    correct: false,
    explanation:
      'Falsch: Die gesetzliche Rente beruht überwiegend auf dem Umlageverfahren. Die Beiträge der Erwerbstätigen finanzieren die laufenden Renten. Ein vollständig angesparter Kapitalstock ist es nicht.',
  },
];

/** Fachbegriffe und kurze Definitionen (z. B. für Begriff-Challenges). */
const terms = [
  { term: 'Zinseszinseffekt', definition: 'Das Mitverzinsen bereits erhaltener Zinsen, wodurch Kapital über die Zeit beschleunigt wächst.' },
  { term: 'Diversifikation', definition: 'Die Verteilung des Kapitals auf verschiedene Anlagen, um Risiken zu verringern.' },
  { term: 'TER', definition: 'Die laufenden jährlichen Kosten eines Fonds (Total Expense Ratio) in Prozent des Fondsvermögens.' },
  { term: 'Notgroschen', definition: 'Eine leicht verfügbare Rücklage für unerwartete Ausgaben, meist drei bis sechs Monatsausgaben.' },
  { term: 'Rendite', definition: 'Der Ertrag einer Geldanlage im Verhältnis zum eingesetzten Kapital, häufig pro Jahr angegeben.' },
  { term: 'Volatilität', definition: 'Das Maß für die Stärke von Kursschwankungen eines Wertpapiers über einen Zeitraum.' },
  { term: 'Dividende', definition: 'Ein Teil des Unternehmensgewinns, der an die Aktionäre ausgeschüttet wird.' },
  { term: 'Inflation', definition: 'Ein allgemeiner und anhaltender Anstieg des Preisniveaus, der die Kaufkraft des Geldes mindert.' },
  { term: 'Beleihungswert', definition: 'Ein vorsichtig ermittelter Immobilienwert, den Banken zur Sicherung von Krediten heranziehen.' },
  { term: 'Haushaltsplan', definition: 'Eine Gegenüberstellung von Einnahmen und Ausgaben über einen Zeitraum zur besseren Übersicht.' },
];

module.exports = { questions, estimation, truefalse, terms };
