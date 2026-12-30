// What's new: the changelog people read at /changelog and in the bots' Help menu. Written by hand,
// never filled from commits, and nobody is notified of it (that is what announcements.ts is for).
//
// To add something: put an item in the newest post, or a new post first in the list, and deploy.
// - Only what people notice, in their words: no refactors, tests or admin features.
// - All three languages, one or two short sentences on one line. Use the names on the buttons.
// - A little markdown works: [text](https://example.com), [text](/log) for a page of this site, and
//   **bold**. Nothing else, and no HTML. The links work on the site and in both bots.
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
    date: "2026-12-30",
    items: [
      {
        kind: "new",
        fi: "Sivusto aukeaa ja arvio toimii nyt myös ilman yhteyttä.",
        en: "The site now opens and the estimate works without a connection too.",
        sv: "Webbplatsen öppnas och uppskattningen fungerar nu även utan anslutning.",
      },
    ],
  },
  {
    date: "2026-12-29",
    items: [
      {
        kind: "new",
        fi: "Ryhmän näyttöä voi ohjata puhelimella: paina ryhmän sivulla näyttölinkin vierestä **Ohjaa**. Voit vaihtaa esimerkiksi teeman, tekstin koon ja äänet, ja näyttö muuttuu heti.",
        en: "You can control a group's screen from your phone: press **Control** beside the screen link on the group's page. You can change the theme, text size and sounds, for example, and the screen follows at once.",
        sv: "Du kan styra gruppens skärm med telefonen: tryck på **Styr** bredvid skärmlänken på gruppens sida. Du kan till exempel ändra temat, textstorleken och ljuden, och skärmen ändras genast.",
        commits: ["d4b1923"],
      },
      {
        kind: "new",
        fi: "Valitse sivustolle väri: Punaviini, Peltimansikka, Lonkero, Jallu, Salmari, Jekku tai Kilju. Uusi Pikimusta-ulkoasu on täysin musta. Ryhmän näytölle ja tv:hen lähetettyyn kuvaajaan voi valita värin, ja tv:hen myös vaalean teeman.",
        en: "Pick a colour for the site: Red Wine, Tin Strawberry, Long Drink, Jallu, Salmiak, Jäger or Homebrew. The new Superdark appearance is completely black. You can pick a colour for a group's screen and for a chart cast to a TV, and a light theme for the TV too.",
        sv: "Välj en färg för webbplatsen: Rödvin, Plåtjordgubbe, Longdrink, Jallu, Salmiak, Jäger eller Hembränt. Det nya utseendet Kolsvart är helt svart. Du kan välja en färg för gruppens skärm och för ett diagram som skickas till en tv, och för tv:n även ett ljust tema.",
        commits: ["3612b74", "e5edbb0", "b1a306e", "b8bb280"],
      },
      {
        kind: "new",
        fi: "Suosikin voi kirjata linkillä. Tallenna linkki NFC-tarraan tai tulosta sen QR-koodi vaikka jääkaapin oveen: kun avaat sen puhelimella, juoma kirjataan, kun vahvistat sen. Linkit löytyvät [Juo-sivun](/log) suosikeista.",
        en: "You can log a favourite with a link. Save the link to an NFC tag or print its QR code for the fridge door: open it with your phone, confirm, and the drink is logged. You'll find the links with your favourites on the [Drink page](/log).",
        sv: "Du kan logga en favorit med en länk. Spara länken på en NFC-tagg eller skriv ut dess QR-kod till kylskåpsdörren: öppna den med telefonen, bekräfta, och drycken loggas. Länkarna finns bland favoriterna på sidan [Drick](/log).",
        commits: ["deeae21", "80d29b6"],
      },
      {
        kind: "better",
        fi: "[Etusivu](/) kertoo, nouseeko arviosi vielä, kuinka korkealle ja mihin aikaan.",
        en: "The [home page](/) tells you whether your estimate is still rising, how high it will go and when.",
        sv: "[Startsidan](/) berättar om din uppskattning fortfarande stiger, hur högt och när.",
        commits: ["7d4f8f1"],
      },
      {
        kind: "better",
        fi: "Viivakoodin lukijassa voi sytyttää puhelimen valon.",
        en: "The barcode scanner can turn on your phone's light.",
        sv: "Streckkodsläsaren kan tända telefonens lampa.",
        commits: ["80d29b6"],
      },
      {
        kind: "better",
        fi: "Tietokoneella kuvaajan voi kopioida kuvana leikepöydälle.",
        en: "On a computer you can copy a chart to the clipboard as a picture.",
        sv: "På datorn kan du kopiera ett diagram som bild till urklipp.",
        commits: ["80d29b6"],
      },
    ],
  },
  {
    date: "2026-12-28",
    items: [
      {
        kind: "new",
        fi: "API-avaimella oma ohjelmasi, esimerkiksi kotinäyttö, voi lukea promillearviosi ja halutessasi myös kirjata juomia. Avaimen luot [Asetuksissa](/settings), ja [ohje](https://github.com/leevilaukka/blakkiskili/blob/main/docs/api.md) on englanniksi.",
        en: "With an API token, a program of your own, such as a home dashboard, can read your estimate and, if you want, log drinks too. Create a token in [Settings](/settings) and see the [documentation](https://github.com/leevilaukka/blakkiskili/blob/main/docs/api.md).",
        sv: "Med en API-nyckel kan ett eget program, till exempel en skärm hemma, läsa din promilleuppskattning och, om du vill, även logga drycker. Du skapar nyckeln i [Inställningar](/settings), och [dokumentationen](https://github.com/leevilaukka/blakkiskili/blob/main/docs/api.md) är på engelska.",
        commits: ["7079e4e", "08e494f", "e1453de", "3e76a96"],
      },
      {
        kind: "new",
        fi: "Vanhat juomat voi poistaa automaattisesti. Mitään ei poisteta, ellet valitse sitä itse [Asetuksissa](/settings).",
        en: "Old drinks can be deleted automatically. Nothing is deleted unless you choose it yourself in [Settings](/settings).",
        sv: "Gamla drycker kan raderas automatiskt. Ingenting raderas om du inte själv väljer det i [Inställningar](/settings).",
        commits: ["a84527c"],
      },
    ],
  },
  {
    date: "2026-12-25",
    items: [
      {
        kind: "new",
        fi: "Ryhmän sivulla näkyvät päivällä viime yön luvut ja kuvaaja.",
        en: "During the day, a group's page shows last night's numbers and chart.",
        sv: "På dagen visar gruppens sida den senaste nattens siffror och diagram.",
        commits: ["44b395d"],
      },
      {
        kind: "new",
        fi: "Verkkoryhmän ylläpitäjät voivat kiinnittää ryhmän sivulle ilmoituksen, esimerkiksi osoitteen tai aikataulun.",
        en: "A web group's admins can pin a notice on the group's page, such as the address or the schedule.",
        sv: "En webbgrupps administratörer kan fästa ett meddelande på gruppens sida, till exempel adressen eller tidtabellen.",
        commits: ["44b395d"],
      },
      {
        kind: "new",
        fi: "Ryhmän näytöillä on uudenvuodenaattona lähtölaskenta vuoden vaihtumiseen.",
        en: "On New Year's Eve, groups' screens count down to midnight.",
        sv: "På nyårsafton räknar gruppernas skärmar ner till midnatt.",
        commits: ["44b395d"],
      },
      {
        kind: "better",
        fi: "Kirjatun juoman aikaa voi muuttaa [Päiväkirjassa](/logbook).",
        en: "You can change the time of a logged drink in the [logbook](/logbook).",
        sv: "Du kan ändra tiden för en loggad dryck i [dagboken](/logbook).",
        commits: ["e1df232"],
      },
      {
        kind: "better",
        fi: "[Ryhmät-sivulla](/groups) voit hakea ryhmiä ja järjestää ne mieleiseksesi.",
        en: "On the [Groups page](/groups) you can search your groups and put them in the order you like.",
        sv: "På sidan [Grupper](/groups) kan du söka bland dina grupper och ordna dem som du vill.",
        commits: ["0d84120"],
      },
    ],
  },
  {
    date: "2026-12-24",
    items: [
      {
        kind: "new",
        fi: "Ryhmillä on oma vuosikatsaus: porukan vuosi juomina, ilman nimiä. Avaa se ryhmän sivulta [Ryhmistä](/groups).",
        en: "Groups have a year in review of their own: everyone's year in drinks together, without names. Open it from the group's page in [Groups](/groups).",
        sv: "Grupperna har en egen årsöversikt: hela gängets år i drycker, utan namn. Öppna den på gruppens sida under [Grupper](/groups).",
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
        fi: "Bläkkiskili puhuu suomen ja englannin lisäksi myös ruotsia. Kielen voit vaihtaa [Asetuksissa](/settings).",
        en: "Bläkkiskili now speaks Swedish too, alongside Finnish and English. You can change the language in [Settings](/settings).",
        sv: "Bläkkiskili talar nu även svenska, utöver finska och engelska. Du kan byta språk i [Inställningar](/settings).",
        commits: ["f317c51"],
      },
      {
        kind: "new",
        fi: "Voit koota omia juomasekoituksia [Juo-sivulla](/log) ja kirjata ne yhdellä napautuksella.",
        en: "You can put together mixed drinks of your own on the [Drink page](/log) and log them with one tap.",
        sv: "Du kan sätta ihop egna blandade drycker på sidan [Drick](/log) och logga dem med ett tryck.",
        commits: ["dad8f88"],
      },
      {
        kind: "new",
        fi: "Voit merkitä [Aamut-sivulle](/hangovers), miltä juhlien jälkeinen aamu tuntui. Merkinnät näet vain sinä.",
        en: "You can note how the morning after felt on the [Mornings page](/hangovers). Only you see your notes.",
        sv: "Du kan anteckna hur morgonen efter kändes på sidan [Morgnar](/hangovers). Bara du ser dina anteckningar.",
        commits: ["dad8f88"],
      },
    ],
  },
  {
    date: "2026-12-19",
    items: [
      {
        kind: "new",
        fi: "[Vuosikatsaus](/year) kokoaa vuotesi juomat korteiksi, ja lopun yhteenvedon voi jakaa kuvana. Löydät sen myös Asetuksista.",
        en: "Your [year in review](/year) gathers your drinks into cards, ending in a summary you can share as a picture. You'll find it in Settings too.",
        sv: "[Årsöversikten](/year) samlar ditt år i drycker på kort, och sammanfattningen i slutet kan du dela som bild. Du hittar den också i Inställningar.",
        commits: ["9e4b38e"],
      },
    ],
  },
];
