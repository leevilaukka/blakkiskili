// Announcements shown once to every user, on their next private interaction with the bot
// after publishedAt. Users who register later never see older ones.
//
// To announce something: append an entry (newest last) and deploy. `text` is Telegram HTML:
// only <b>, <i>, <code> and <a href="..."> tags; escape & < > as &amp; &lt; &gt;.
//
// On the website the same text is shown as a banner. With `push: true` it is also sent at publish
// time, as one message: Telegram, else Discord DM, else Web Push. A delivery on any channel counts,
// so a notice isn't repeated elsewhere. Keep publishedAt unique: it is the announcement's id.
//
// `buttons` (max 5, one row each) put link buttons (https `url`) or menu buttons (`node`, e.g.
// "stats") under the message in Telegram and Discord, with `textEn`/`textSv` labels. The site's
// banner shows the link buttons only, and a Web Push tap opens the first one that leads to a page of
// the site. `miniapp: "/year"` next to a `url` opens that page in the Mini App in Telegram (where the
// bot has one), goes to it directly on the site, and the url is used elsewhere. Keep the important
// link in the text too.
//
// Examples:
//   { publishedAt: "2026-12-01T12:00:00+02:00", text: "Uutta: /kuvaaja piirtää nyt myös ennusteen!" },
//   { publishedAt: "2026-12-02T18:00:00+02:00", text: "Bläkkiskili täyttää vuosia!", push: true },

import type { StartPage } from "../shared/startapp.ts";

/**
 * A button under the announcement in Telegram and Discord, and (links only) on the website's banner:
 * a link (`url`, https), optionally opening in the Mini App in Telegram
 * (`miniapp`), or a menu button (`node`, as in `m:<node>`, e.g. "stats"). The label falls back to
 * the Finnish `text` where a translation is missing.
 */
export type AnnouncementButton = {
  text: string;
  textEn?: string;
  textSv?: string;
} & (
  | {
      url: string;
      /**
       * A page of the site with a fixed Mini App link (StartPage in shared/startapp.ts, e.g. "/year") that Telegram opens in the Mini
       * App instead of `url`, when the bot has a Main Mini App. `url` is for Discord and the rest.
       */
      miniapp?: StartPage;
      node?: never;
    }
  | { node: string; url?: never; miniapp?: never }
);

export interface Announcement {
  publishedAt: string; // ISO 8601 with offset, unique
  text: string;
  /**
   * The same in English, for those whose bot speaks English (src/i18n.ts). Optional: without it they
   * get the Finnish text under an English heading.
   */
  textEn?: string;
  /** The same in Swedish, for those whose bot speaks Swedish. Optional: without it they get the Finnish text. */
  textSv?: string;
  /** Buttons under the message in the bots, one row each, at most 5. */
  buttons?: AnnouncementButton[];
  /** Show it as a banner on the website too (default true). The bot still sends it either way. */
  showOnWeb?: boolean;
  /** Send it at publish time too, without waiting for the next use (default false; for bigger news only). */
  push?: boolean;
}

export const ANNOUNCEMENTS: Announcement[] = [
  {
    publishedAt: "2026-12-10T18:58:00+02:00",
    showOnWeb: false,
    text: `🐐 <b>Bäää! On ilon ja onnen päivä, Kili on oppinut uusia temppuja!</b>

Vanha vuohi pääsi ansaitulle eläkkeelle, ja laitumelle jäi kirmaamaan Bläkkiskili. Rippaus mitataan samalla kaavalla kuin ennenkin, mutta pikku-Kili ei ole pysynyt aitauksessaan:

🍺 <b>Koko Alkon hylly taskussa</b>
Telegramissa kirjoita privassa <code>@blakkiskili_bot jallu 4 cl</code>, Discordissa <code>/juoma</code> ja tuotteen nimi. Suosikit saa pikanapeiksi, ammattilaiskäyttöön. Kalorit lasketaan myös, halusit tai et.

📷 <b>Kili syö viivakoodeja</b>
Lähetä kuva tai numero (Discordissa <code>/viivakoodi</code>). Jos Alko ei tunne tölkkiäsi, opeta se Kilille, niin muutkin saavat sen.

🌐 <b>Kili muutti nettiin</b>
<a href="https://blakkiskili.party">blakkiskili.party</a>, kirjautumislinkki komennolla /web. Päiväkirja, reaaliaikaiset käyrät ja viivakoodiskanneri. Asenna puhelimeen, niin vuohenpoika kulkee mukana.

📺 <b>Promillet telkkariin</b>
Ryhmän näyttölinkillä koko bileiden meno näkyy isolta ruudulta. Ujoille /nimeton. Verkossa voi myös perustaa ryhmän ilman Telegramia ja haalia porukan mukaan <b>pikakutsulla</b>.

🎮 <b>Bää myös Discordissa</b>
Lisää botti verkkosivun Ryhmät-sivulta. Puhekanavalle saa ryhmän tilanteen näkyviin aktiviteettina.

🎯 <b>Tiede!</b>
Löytyykö alkometri? Puhalla ja kerro lukema: /mittaus. Kun puhalluksia on kertynyt tarpeeksi eri illoilta, Kili voi sovittaa laskennan juuri sinuun. (Kumpikaan luku ei kerro, oletko ajokunnossa. Edes Kili ei ole niin viisas.)

🔒 <b>Kili ei kieli</b>
Tunnisteet tiivistetään ja nimet salataan. /tiedot antaa kaikki tietosi, ja tunnuksen saa poistettua asetuksista milloin vain.

💾 Vieläkö vuohen aikaiset CSV-tiedostot lojuvat latauskansiossa? /tuo herättää sumean historiasi henkiin.

Lörs lärä ja hyviä kellotteluja! Muista juoda vettä. 🐐`,
  },
  {
    // The year review's launch. The home page's card shows January 1-14 (web/src/lib/year/year.ts), so
    // the site needs no banner as well.
    publishedAt: "2027-01-01T11:00:00+02:00",
    showOnWeb: false,
    push: true,
    // The Mini App in Telegram, the site elsewhere.
    buttons: [
      {
        text: "🎉 Avaa vuosikatsaus",
        textEn: "🎉 Open your year review",
        textSv: "🎉 Öppna din årssammanfattning",
        url: "https://blakkiskili.party/year",
        miniapp: "/year",
      },
    ],
    text: `🎉 <b>Bäää! Vuotesi 2026 Bläkkiskilissä on valmis</b>

Kili pureskeli koko vuoden kirjaukset ja kokosi niistä korttipinon: montako iltaa, mikä juoma vei voiton, mikä oli vuoden isoin ilta ja kuinka pitkään valvottiin. Lopuksi selviää, millainen juoja olet, ja yhteenvedon voi jakaa kuvana.

👥 Ryhmilläkin on omansa, ilman nimiä: se löytyy ryhmän sivulta verkosta (/web ryhmässä).

👉 Selaimella osoitteessa <a href="https://blakkiskili.party/year">blakkiskili.party/year</a> (kirjautumislinkki: /web privassa)

📣 Kili on oppinut muutakin uutta: katso <a href="https://blakkiskili.party/changelog">blakkiskili.party/changelog</a>

Hyvää uutta vuotta! 🐐`,
    textEn: `🎉 <b>Baaa! Your 2026 in Bläkkiskili is ready</b>

Kili chewed through the whole year's drinks and made a stack of cards out of them: how many nights, which drink won, the biggest night of the year and how late it went. At the end you find out what kind of drinker you are, and the summary can be shared as a picture.

👥 Groups have one too, without names: find it on the group's page on the website (/web in a group chat).

👉 In a browser at <a href="https://blakkiskili.party/year">blakkiskili.party/year</a> (sign-in link: /web in a private chat)

📣 Kili has learned other new things too: see <a href="https://blakkiskili.party/changelog">blakkiskili.party/changelog</a>

Happy New Year! 🐐`,
    textSv: `🎉 <b>Bääää! Ditt 2026 i Bläkkiskili är klart</b>

Kili tuggade igenom hela årets loggningar och gjorde en korthög av dem: hur många kvällar, vilken dryck som vann, årets största kväll och hur sent det blev. Till sist får du veta vilken sorts drickare du är, och sammanfattningen kan delas som bild.

👥 Grupper har också en egen, utan namn: den finns på gruppens sida på webben (/web i en gruppchatt).

👉 I webbläsaren på adressen <a href="https://blakkiskili.party/year">blakkiskili.party/year</a> (inloggningslänk: /web i ett privat meddelande)

📣 Kili har lärt sig annat nytt också: se <a href="https://blakkiskili.party/changelog">blakkiskili.party/changelog</a>

Gott nytt år! 🐐`,
  },
];
