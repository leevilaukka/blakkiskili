// What's new: the changelog people read at /changelog and in the bots' Help menu. Written by hand,
// never filled from commits, and nobody is notified of it (that is what announcements.ts is for).
//
// To add something: put an item in the newest post, or a new post first in the list, and deploy.
// - Only what people notice, in their words: no refactors, tests or admin features.
// - All three languages, plain text (no HTML), one or two short sentences. Use the names on the buttons.
// - `commits`: the short hashes (7 to 40 characters) of the commits that made it, linked to GitHub on
//   the site. A commit can't name itself, so the entry comes in a later commit than the change.
//
// The rules and the way to list commits not yet considered are in .claude/rules/changelog.md.

/** new: something that wasn't there; better: something that works better; fixed: something that was broken. */
export type ChangeKind = "new" | "better" | "fixed";

export interface Change {
  kind: ChangeKind;
  fi: string;
  en: string;
  sv: string;
  /** Hashes of the commits behind it, in the repository at REPO_URL. */
  commits?: readonly string[];
}

export interface ChangelogPost {
  /** The day it went live, YYYY-MM-DD. One post a day at most. */
  date: string;
  items: readonly Change[];
}

/** Where the commits are. */
export const REPO_URL = "https://github.com/leevilaukka/blakkiskili";

export const commitUrl = (hash: string) => `${REPO_URL}/commit/${hash}`;

/** Newest first. */
export const CHANGELOG: readonly ChangelogPost[] = [
  {
    date: "2026-12-29",
    items: [
      {
        kind: "new",
        fi: "Suosikeilla on omat linkit. Tallenna linkki NFC-tarraan tai tulosta sen QR-koodi, niin kirjaat juoman puhelimella melkein suoraan jääkaapin ovesta. Linkit löytyvät Juo-sivun suosikeista.",
        en: "Favourites have links of their own. Save one to an NFC tag or print its QR code, and you can log a drink with your phone almost straight from the fridge door. You'll find the links with your favourites on the Drink page.",
        sv: "Favoriterna har egna länkar. Spara en länk på en NFC-tagg eller skriv ut dess QR-kod, så loggar du en dryck med telefonen nästan direkt från kylskåpsdörren. Länkarna finns bland favoriterna på sidan Drick.",
        commits: ["deeae21", "80d29b6"],
      },
      {
        kind: "better",
        fi: "Etusivu kertoo, jos arviosi nousee vielä, ja kuinka korkealle ja mihin aikaan.",
        en: "The home page tells you if your estimate is still rising, how high it will go and when.",
        sv: "Startsidan berättar om din uppskattning fortfarande stiger, hur högt och när.",
        commits: ["7d4f8f1"],
      },
      {
        kind: "better",
        fi: "Viivakoodin lukijassa voi sytyttää puhelimen valon, ja kuvaajan voi tietokoneella kopioida kuvana leikepöydälle.",
        en: "The barcode scanner can turn on your phone's light, and on a computer you can copy a chart to the clipboard as a picture.",
        sv: "Streckkodsläsaren kan tända telefonens lampa, och på datorn kan du kopiera ett diagram som bild till urklipp.",
        commits: ["80d29b6"],
      },
    ],
  },
  {
    date: "2026-12-28",
    items: [
      {
        kind: "new",
        fi: "API-avaimella oma ohjelmasi, esimerkiksi kotinäyttö, voi lukea promillearviosi ja halutessasi myös kirjata juomia. Avaimen luot Asetuksissa.",
        en: "With an API token, a program of your own, such as a home dashboard, can read your estimate and, if you want, log drinks too. Create a token in Settings.",
        sv: "Med en API-nyckel kan ett eget program, till exempel en skärm hemma, läsa din promilleuppskattning och om du vill även logga drycker. Du skapar nyckeln i Inställningar.",
        commits: ["7079e4e", "08e494f", "e1453de", "3e76a96"],
      },
      {
        kind: "new",
        fi: "Vanhat juomat voi poistaa automaattisesti. Mitään ei poisteta, ellet valitse sitä itse Asetuksissa.",
        en: "Old drinks can be deleted automatically. Nothing is deleted unless you choose so yourself in Settings.",
        sv: "Gamla drycker kan raderas automatiskt. Ingenting raderas om du inte själv väljer det i Inställningar.",
        commits: ["a84527c"],
      },
    ],
  },
  {
    date: "2026-12-25",
    items: [
      {
        kind: "new",
        fi: "Ryhmän sivu näyttää päivällä viime yön luvut ja kuvaajan, ja verkkoryhmän ylläpitäjät voivat kiinnittää sivulle ilmoituksen.",
        en: "During the day a group's page shows last night's numbers and chart, and a web group's admins can pin a notice on the page.",
        sv: "På dagen visar gruppens sida den senaste nattens siffror och diagram, och en webbgrupps administratörer kan fästa ett meddelande på sidan.",
        commits: ["44b395d"],
      },
      {
        kind: "new",
        fi: "Ryhmän näytöt laskevat uuteen vuoteen.",
        en: "Groups' screens count down to the New Year.",
        sv: "Gruppernas skärmar räknar ner till nyåret.",
        commits: ["44b395d"],
      },
      {
        kind: "better",
        fi: "Päiväkirjassa voit muuttaa kirjatun juoman aikaa, ja Ryhmät-sivulla voit hakea ryhmiä ja järjestää ne mieleiseksesi.",
        en: "In the logbook you can change the time of a logged drink, and on the Groups page you can search your groups and put them in the order you like.",
        sv: "I dagboken kan du ändra tiden för en loggad dryck, och på sidan Grupper kan du söka bland dina grupper och ordna dem som du vill.",
        commits: ["e1df232", "0d84120"],
      },
    ],
  },
  {
    date: "2026-12-24",
    items: [
      {
        kind: "new",
        fi: "Ryhmillä on oma vuosikatsaus: porukan vuosi juomina, ilman nimiä.",
        en: "Groups have a year in review of their own: everyone's year in drinks together, without names.",
        sv: "Grupperna har en egen årsöversikt: hela gängets år i drycker, utan namn.",
        commits: ["7543d63"],
      },
      {
        kind: "better",
        fi: "Pikakutsun QR-koodin voi näyttää koko ruudulla tai tulostaa julisteeksi tai pöytäkorteiksi. Kutsun nimeä ja päättymisaikaa voi muuttaa jälkikäteen.",
        en: "A quick invite's QR code can fill the screen or be printed as a poster or table cards. You can change an invite's name and end time afterwards.",
        sv: "En snabbinbjudans QR-kod kan visas i helskärm eller skrivas ut som affisch eller bordskort. Inbjudans namn och sluttid går att ändra i efterhand.",
        commits: ["e07e68d", "8e61155"],
      },
      {
        kind: "better",
        fi: "Verkkosivu sai uuden ilmeen.",
        en: "The website has a new look.",
        sv: "Webbplatsen har fått ett nytt utseende.",
        commits: ["f844847"],
      },
    ],
  },
  {
    date: "2026-12-21",
    items: [
      {
        kind: "new",
        fi: "Bläkkiskili puhuu nyt myös ruotsia, suomen ja englannin lisäksi. Kielen vaihdat Asetuksissa.",
        en: "Bläkkiskili now speaks Swedish too, alongside Finnish and English. Change the language in Settings.",
        sv: "Bläkkiskili talar nu även svenska, utöver finska och engelska. Du byter språk i Inställningar.",
        commits: ["f317c51"],
      },
      {
        kind: "new",
        fi: "Voit koota omia juomasekoituksia ja kirjata ne yhdellä napautuksella. Aamulla voit myös merkitä, miltä olo tuntuu: merkinnät näet vain sinä.",
        en: "You can put together mixed drinks of your own and log them with one tap. You can also note how the morning after feels: only you see the notes.",
        sv: "Du kan sätta ihop egna blandade drycker och logga dem med ett tryck. Du kan också anteckna hur morgonen efter känns: anteckningarna ser bara du.",
        commits: ["dad8f88"],
      },
    ],
  },
  {
    date: "2026-12-19",
    items: [
      {
        kind: "new",
        fi: "Vuosikatsaus kokoaa vuotesi juomat korteiksi, joista voit jakaa yhteenvedon kuvana. Se löytyy Asetuksista.",
        en: "Your year in review gathers your drinks into cards, with a summary you can share as a picture. You'll find it in Settings.",
        sv: "Årsöversikten samlar ditt år i drycker på kort, med en sammanfattning som du kan dela som bild. Den finns i Inställningar.",
        commits: ["9e4b38e"],
      },
    ],
  },
];
