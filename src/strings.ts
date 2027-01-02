// User-facing texts, ported from the original app/strings.js and converted to Telegram HTML.
// Placeholders are filled with fmt(), which escapes values. Finnish (FI) is the source; English
// (strings.en.ts) and Swedish (strings.sv.ts) must have the same keys and placeholders, which the type checker and
// test/i18n.test.ts enforce. S, D and PLATFORM_NAMES answer in the language of the update being
// handled (src/i18n.ts), so read them when the text is needed, never at module load.
// Texts about the operator, privacy and code were rewritten for v2: review them before launch.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { localized } from "./i18n.ts";
import { EN, D_EN, PLATFORM_NAMES_EN } from "./strings.en.ts";
import { SV, D_SV, PLATFORM_NAMES_SV } from "./strings.sv.ts";

export const E = {
  beers: "🍻",
  wine: "🍷",
  glasses: "🥂",
  shot: "🥃",
  memo: "📝",
  cross: "❌",
  gear: "⚙",
  person: "👤",
  people: "👥",
  scale: "⚖",
  ruler: "📏",
  female: "♀",
  male: "♂",
  trash: "🗑",
  refresh: "🔃",
  star: "🌟",
  stopwatch: "⏱",
  floppy: "💾",
  chart: "📊",
  info: "ℹ",
  goat: "🐐",
  inbox: "📥",
  link: "🔗",
  key: "🔑",
  tv: "📺",
  hidden: "🙈",
  absent: "🚫",
  favorite: "⭐",
  web: "🌐",
  megaphone: "📣",
} as const;

const PLATFORM_NAMES_FI = {
  telegram: "Telegram",
  discord: "Discord",
  google: "Google",
  microsoft: "Microsoft",
  github: "GitHub",
  passkey: "Pääsyavain",
} as const;

/** Strings of the same shape as `T`, any text: the type of a translation. */
export type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => Widen<R>
    : T extends readonly (infer U)[]
      ? readonly Widen<U>[]
      : { readonly [K in keyof T]: Widen<T[K]> };

export type PlatformNames = Widen<typeof PLATFORM_NAMES_FI>;
export const PLATFORM_NAMES: PlatformNames = localized({ fi: PLATFORM_NAMES_FI, en: PLATFORM_NAMES_EN, sv: PLATFORM_NAMES_SV });

export const randomDrinkResponse = () => S.drink_responses[Math.floor(Math.random() * S.drink_responses.length)]!;

const FI = {
  // The replies to a logged drink (randomDrinkResponse); the original's, English ones included.
  drink_responses: [
    "Bäää.",
    "Uuteen nousuun.",
    "Muista juoda vettä!",
    "Aamu alkaa A:lla.",
    "Muista juoda vettä!",
    "Juo viinaa, viina on hyvää.",
    "Meno on meno.",
    "Lörs lärä, viinaa!",
    "Muista juoda vettä!",
    "Bäätöntä menoa!",
    "Loers laerae, booze!",
    "Remember to drink water!",
    "To the new rise.",
    "Go is go.",
    "Morning begins with A",
    "Drink booze, booze is good.",
  ],

  // A pikakutsu shared from the Mini App as a prepared message (POST /api/groups/:group/jams/:ref/share):
  // the site's invite card as its link preview, and a button that opens it in the Mini App.
  jam_share: {
    title: "Pikakutsu ryhmään {group}",
    text: "Liity ryhmään <b>{group}</b> Bläkkiskilissä. Kutsu on voimassa {until} asti.",
    text_open: "Liity ryhmään <b>{group}</b> Bläkkiskilissä.",
    button: "Liity ryhmään",
  },
  yes: "Kyllä",
  no: "En",
  back: "« Takaisin",
  male: "Mies",
  female: "Nainen",
  /** "0.9 annosta": a serving's standard drinks (product buttons, inline results). */
  standard_drinks: "{n} annosta",

  /** Names the website's API gives when there is none of its own. */
  site: {
    discord_server: "Discord-palvelin",
    discord_user: "Discord-käyttäjä",
    telegram_group: "Telegram-ryhmä",
    telegram_user: "Telegram-käyttäjä",
    former_member: "Entinen jäsen",
  },

  // Settings → the bots' language (src/i18n.ts). The button and the prompt are in both languages,
  // so whoever doesn't read the current one finds theirs; the names are each in their own.
  language: {
    button: "🌐 Kieli · Language · Språk",
    title: "Kieli · Language · Språk",
    on_select:
      "Valitse kieli, jolla vastaan sinulle. Ryhmissä puhun aina suomea.\n\nChoose the language I use with you. In groups I always speak Finnish.\n\nVälj vilket språk jag använder med dig. I grupper talar jag alltid finska.",
    names: { fi: "🇫🇮 Suomi", en: "🇬🇧 English", sv: "🇸🇪 Svenska" },
    current: "✅ {name}",
    changed: "Kieli vaihdettu: suomi.",
  },

  // The /kuvaaja and /yhteenveto chart (src/lib/chart.ts labels, src/chartimage.ts).
  chart: {
    title: "Promillekuvaaja",
    title_of: "Promillekuvaaja feat. {name}",
    night_title: "{Weekday}-ilta feat. {name}",
    prev: "‹ Edellinen",
    next: "Seuraava ›",
    all: "Kaikki",
    axis_permilles: "Promillet",
    axis_time: "Aika",
    now: "nyt",
    forecast: "ennuste",
    subtitle: "Arvioitu veren alkoholipitoisuus · {date} klo {time}",
    subtitle_range: "Arvioitu veren alkoholipitoisuus {from} – {to} · luvut ovat huippuja",
    at: "{date} klo {time}",
  },

  // Link texts of /web.
  links: {
    open_site: "Avaa Bläkkiskili",
    open_data: "Avaa tietojen lataus",
    open_group: "Avaa ryhmän sivu",
    here: "täällä",
  },

  // The sentences /about and the help texts end with (contactExtras, versionText in src/bot/context.ts).
  contact: {
    source: " Lähdekoodi: {url}.",
    version_link: ' Versio: <a href="{url}">{short}</a>.',
    version_code: " Versio: <code>{short}</code>.",
    maintainer: "\n\nYlläpitäjä: {who}.",
    maintainer_telegram: "\n\nYlläpitäjä: {who}. Kysymykset, ideat ja bugiraportit voi lähettää suoraan Telegramissa.",
  },

  short_permilles: "<b>Nyt:</b> {permilles}‰ - <b>30min:</b> {permilles30Min}‰",
  long_permilles:
    "<b>Nyt:</b> {permilles}‰ - <b>30min:</b> {permilles30Min}‰.\nVeressäsi on {grams} grammaa alkoholia, joka vastaa {standard_drinks} annosta. Olet selvinpäin {hours}h {minutes}min päästä.\n\nViimeisen kolmen päivän tapahtumat:\n{drink_list}",

  header: E.goat + " <b>Bäää - {title}</b> " + E.goat + "\n\n",
  header_permilles: "<b>Nyt:</b> {permilles}‰ - <b>30min:</b> {permilles30Min}‰\n\n",

  user404: "Rekisteröidy ensiksi: avaa /start minulle privaviestinä ja valitse Luo tunnus, tai käytä komentoa /tunnus.",
  user404_group: "Rekisteröidy ensiksi lähettämällä minulle privaviestinä /start.",
  terms_required: "Hyväksy ensin käyttöehdot: luo tunnus uudelleen komennolla /tunnus.",
  use_only_in_private: "Käytä komentoa vain minun kanssa privaviestinä!",
  use_only_in_chats: "Käytä komentoa vain ryhmissä!",
  start_in_group: "Moro! Lähetä ryhmään /moro, niin pääset sen listauksiin. Jos sinulla ei ole vielä tunnusta, lähetä ensin minulle privaviestinä /start.",
  unauthorized: "Ei käyttöoikeutta.",
  error: "Vakava virhe! Aloita komento alusta, niin yleensä poistuu sillä.",
  unknown_text: "Mitä? Avaa valikko komennolla /start tai katso ohjeet komennolla /help.",
  // Restrictions an admin has set on an account (src/services/restrictions.ts, src/bot/restricted.ts).
  // The same texts tell the person when one is set (sent to them) and when it stops them.
  restricted: {
    until: "{date} asti",
    forever: "toistaiseksi",
    all: "🚫 Ylläpitäjä on estänyt tunnuksesi käytön {when}.\n\nVoit silti ladata kaikki tietosi komennolla /tiedot, lukea ohjeet ja tietosuojaselosteen (/help) ja poistaa tunnuksesi.",
    products: "🚫 Ylläpitäjä on estänyt sinulta tuotteiden lisäämisen ja muokkaamisen {when}.",
    reports: "🚫 Ylläpitäjä on estänyt sinulta virheilmoitusten lähettämisen {when}.",
    delete_button: "🗑 Poista tunnus",
    help_button: "ℹ Ohjeet ja tietosuoja",
    /** Flooding again and again (RateLimiter's cooldown): no answers for a while. */
    cooldown: "Hidasta vähän! 🐐 Liikaa viestejä toistuvasti, joten vastaan taas noin {minutes} min päästä.",
    /** Too many messages at once (src/bot/ratelimit.ts), the first time. */
    flood: "Hidasta vähän! 🐐 Liikaa viestejä lyhyessä ajassa, yritä hetken päästä uudelleen.",
  },

  start: {
    title: "Bläkkiskili",
    on_select:
      "Veressäsi on {grams} grammaa alkoholia, joka vastaa {standard_drinks} annosta. Olet selvinpäin {hours}h {minutes}min päästä.{energy}{drink_list}",
    drinks3h: "\n\n<b>Viimeisen kolmen tunnin tapahtumat:</b>\n{list}",
    on_select_nonuser:
      "Bläkkiskili auttaa sinua ja ystäviäsi seuraamaan rippauksesi (lue: promillejesi) tasoa. Luo ensimmäiseksi tunnus valitsemalla <b>Luo tunnus</b>. Tunnuksen luomisen jälkeen voit alkaa kellottamaan juomia sisään juomavalikosta. Annan sinulle arvioita rippauksesta promillejen muodossa. Minut voi myös lisätä ryhmään, jolloin kerron /promillet-komennolla kaikkien ryhmässä olevien rippitasot. Jokaisen ryhmäläisen täytyy kuitenkin sanoa ryhmässä /moro, jotta he pääsevät rippilistaukseen mukaan.\n\nKäytitkö vanhaa Bläkkisvuohea? Voit tuoda tietosi valitsemalla <b>Tuo vanhat tiedot</b>.\n\nTunnuksen luomisen jälkeen voit käyttää Bläkkiskiliä myös <a href=\"https://blakkiskili.party\">verkkokäyttöliittymän</a> kautta. Verkkokäyttöliittymä tarjoaa myös hieman lisäominaisuuksia, kuten juomapäiväkirjan sekä ryhmäkuvaajat isolla ruudulla. Kirjautumislinkin saa /web-komennolla.",
  },

  juo: {
    button: E.glasses + " Juo",
    title: "Juo",
    drinks1h: "<b>Viimeisen tunnin tapahtumat:</b>\n{list}\n\n",
    on_select:
      "Valitse juomasi alla olevista valikoista. Jos et löydä etsimääsi, klikkaa <b>Oma juoma</b>. Jos olet unohtanut lisätä juomia, voit lisätä ne takautuvasti valitsemalla <b>Jälkikellotus</b>. Jos lisäsit vahingossa väärän juoman, valitse <b>Kumoa</b>. Alimmat napit ovat pikavalintoja: omat <b>Suosikit</b> ja kaksi viimeisintä juomaa.",
    on_drink: "{drink_response}\n\nJuoma tallennettu: {drink}{energy}",
    miedot: { button: E.beers + " Miedot", title: "Miedot", on_select: "Valitse mieto." },
    viinit: { button: E.wine + " Viinit", title: "Viinit", on_select: "Valitse viini." },
    shotit: { button: E.shot + " Shotit", title: "Shotit", on_select: "Valitse shotti." },
    oma: {
      button: E.memo + " Oma juoma",
      title: "Oma juoma",
      on_select: "Tilastoi oma juomasi. {help}",
      help: "Kirjoita juoma muodossa senttilitrat prosentit.\nEsim.\n<code>33cl 5.1%</code>, tai <code>33 5.1</code>",
      error_words: "Liian paljon tai vähän sanoja. {help}",
      error_cl: "Senttilitrat ei ole numero. {help}",
      error_vol: "Prosentti ei ole numero. {help}",
      error_exceeds: "Absoluuttisen alkoholin määrä on liian suuri. Tarkista numerot.",
      description: "Oma juoma - {cl}cl {vol}%",
    },
    favorites: {
      button: E.favorite + " Suosikit",
      title: "Suosikit",
      on_select:
        "Suosikit ovat omia pikavalintojasi: yksi napautus kirjaa juoman samalla määrällä uudestaan. Ne näkyvät myös Juo-valikossa. Voit pitää enintään {max} suosikkia.\n\nLisää suosikiksi viimeisin kirjaamasi juoma valitsemalla <b>Lisää viimeisin juoma</b>. Valitse suosikki, niin voit kirjata sen, valita toisen määrän tai poistaa sen.",
      empty: "Sinulla ei ole vielä suosikkeja.",
      add_button: "➕ Lisää viimeisin juoma",
      remove_button: E.trash + " Poista suosikeista",
      log_button: "Kirjaa",
      detail: "<b>{name}</b>\n\nKirjaa juoma sellaisenaan tai valitse toinen määrä samaa tuotetta. Voit myös poistaa suosikin.",
      added: "Lisätty suosikkeihin: {name}",
      exists: "{name} on jo suosikeissa.",
      full: "Suosikkeja voi olla enintään {max}. Poista ensin jokin.",
      no_drinks: "Et ole vielä kirjannut juomia, joten ei ole mitä lisätä.",
      removed: "Suosikki poistettu: {name}",
      gone: "Suosikkia ei löytynyt.",
    },
    mixes: {
      button: "🍹 Omat drinkit",
      title: "Omat drinkit",
      on_select: "Yksi napautus kirjaa drinkin. Drinkkejä tehdään osista ja muokataan verkkosivulla: Lisää juoma → Oma juoma → <b>Tee drinkki osista</b>.",
      gone: "Drinkkiä ei löytynyt.",
    },
    late: {
      button: E.stopwatch + " Jälkikellotus",
      title: "Jälkikellotus",
      on_select:
        "Jälkikellottamalla voit tilastoida unohtuneet juomat monta tuntia jälkikäteen.\n\nKuinka pitkältä aikaväliltä haluat syöttää unohtuneita juomia? Syötä aikaväli tunneissa.\n\nEsimerkiksi kaksi ja puoli tuntia: <b>2.5</b>\nYksi tunti ja 15 minuuttia: <b>1.25</b>",
      hours_error: "Tunnit väärin. Syötä arvo väliltä 0-24.",
      input_drinks:
        "Kirjoita juomia seuraavassa muodossa:\nSenttilitrat Tilavuusprosentti.\nEsimerkiksi: <code>33 4.7</code>\n\nErota eri juomat joko rivinvaihdolla, tai kirjoita useampi viesti.",
      words_error: "Sanojen määrän täytyy olla parillinen luku.",
      drink_error: "Tarkista juoman {drink} senttilitrat ja tilavuusprosentti!",
      out_of_limits: "Tarkista juoman {drink} senttilitrat ja tilavuus, nyt alkoholin määrä ylittää rajat!",
      drinks_correct:
        "{count} juoma(a) syötetty onnistuneesti. Voit jatkaa juomien lisäämistä tai painaa <b>Tallenna</b> tilastoidaksesi syötetyt juomat.\n\nNykyiset syötetyt juomat:\n{list}",
      drink_name: "Jälkikellotus",
      save: E.floppy + " Tallenna",
      saved: "{drink_response} {count} juomaa jälkikellotettu onnistuneesti!\n\n{short}",
      nothing_to_save: "Ei tallennettavia juomia. Aloita jälkikellotus alusta.",
    },
    undo: {
      button: E.cross + " Kumoa",
      title: "Kumoa",
      on_select:
        "Olet kumoamassa viimeksi juodun juomasi. Oletko varma?\n\nKumottava juoma:\n<b>Nimi:</b> {name}\n<b>Juotu:</b> {created}",
      no_drinks: "Ei kumottavia juomia.",
      success:
        "Kumoaminen onnistui. Olet enää nyt <b>{permilles}‰</b> humalassa ja 30min päästä <b>{permilles30Min}‰</b> humalassa.",
    },
  },

  search: {
    button: "🔎 Hae Alkosta",
    title: "Hae Alkosta",
    prompt:
      "Kirjoita juoman nimi, esim. <code>karhu</code>, <code>lapin kulta</code> tai <code>jallu</code>. Voit lisätä perään määrän, esim. <code>jallu 3 cl</code>. Haku kattaa Alkon valikoiman (tiedot: <a href=\"https://alkometriikka.fi\">Alkometriikka</a>). Voit myös lähettää kuvan viivakoodista tai kirjoittaa sen numerot.",
    results: "Osumat haulle <b>{q}</b>. Voit myös kirjoittaa uuden haun.",
    none: "Ei osumia haulle <b>{q}</b>. Kokeile toista nimeä tai käytä <b>Oma juoma</b> -nappia.",
    product: "<b>{name}</b>\n{details}\n\nValitse määrä:",
    product_link: "Lisätietoja Alkometriikassa",
    alko_link: "Alkon sivulla",
    price: "Alkossa {price} / {size}",
    per_standard_drink: "{price} / annos",
    gone: "Tuotetta ei enää löydy valikoimasta. Hae uudelleen.",
    custom_button: "✏️ Muu määrä",
    custom_prompt:
      "<b>{name}</b> ({abv} %)\n\nKirjoita juomasi määrä, esim. <code>3 cl</code>, <code>25</code> (= cl) tai <code>0,5 l</code>.",
    custom_invalid: "En ymmärtänyt määrää.",
    custom_too_much: "Määrä on liian suuri yhdelle juomalle (haku <b>{q}</b>). Tarkista luku.",
    more: "🔎 Hae lisää",
    to_menu: "🥂 Juo-valikko",
    inline_register: "Luo ensin tunnus",
    inline_private: "Kellota juomat yksityisesti",
    inline_unavailable: "Haku ei ole juuri nyt käytössä",
    feedback_off:
      "Juomaa ei tallennettu: botin inline-palaute on pois päältä. Käytä hakua Juo-valikosta.\n\n(Ylläpitäjälle: BotFather → /setinlinefeedback → Enabled.)",
  },

  energy: {
    session: "Tämän illan juomissa on noin <b>{kcal}</b> kcal.{unknown}",
    // Custom and late-logged drinks, and drinks imported from the old bot, have no energy data.
    unknown: " Energiatieto puuttuu {count} juomalta.",
  },

  barcode: {
    title: "Viivakoodi",
    found: "Viivakoodi <code>{ean}</code> kuuluu tälle tuotteelle.",
    gone: "Viivakoodi <code>{ean}</code> kuuluu tuotteelle, jota ei enää löydy Alkon valikoimasta. Jos tuotetta myydään muualla, voit lisätä sen itse.",
    found_custom: "Viivakoodi <code>{ean}</code> kuuluu tälle käyttäjien lisäämälle tuotteelle.",
    alcohol_free: "Viivakoodi <code>{ean}</code> kuuluu tuotteelle <b>{name}</b>, mutta se on alkoholiton (alle 1 %), joten sitä ei voi merkitä juomaksi.",
    unknown: "Alko ei tunne viivakoodia <code>{ean}</code>. Voit hakea tuotetta nimellä, tai jos se on esimerkiksi kaupan tuote, lisätä sen itse.",
    invalid: "En tunnistanut viivakoodia. Lähetä numerot tai selkeä kuva viivakoodista.",
    no_code_in_photo: "En löytänyt kuvasta viivakoodia. Yritä uudelleen lähempää ja tasaisessa valossa, tai kirjoita numerot.",
    photo_failed: "Kuvan lukeminen epäonnistui. Kirjoita viivakoodin numerot.",
    off: "Viivakoodit eivät ole käytössä.",
    rate_limited: "Viivakoodeja on haettu juuri paljon. Kokeile hetken päästä uudelleen.",
    unavailable: "Viivakoodin <code>{ean}</code> haku ei onnistunut juuri nyt. Kokeile myöhemmin uudelleen.",
  },

  // Products users add for barcodes Alko doesn't know. Shared with everyone, kept in the bot only.
  custom: {
    add_button: "➕ Lisää tuote",
    edit_button: "✏️ Muokkaa tuotetta",
    delete_button: E.trash + " Poista tuote",
    skip_button: "Ohita",
    title_add: "Lisää tuote",
    title_edit: "Muokkaa tuotetta",
    kind_prompt:
      "Lisäät tuotteen viivakoodille <code>{ean}</code>. Tuote näkyy kaikille, jotka lukevat saman viivakoodin, joten kirjoita tiedot pakkauksesta.\n\nMikä juoma on kyseessä?",
    kind_prompt_edit: "Muokkaat viivakoodin <code>{ean}</code> tuotetta <b>{name}</b>.\n\nMikä juoma on kyseessä?",
    kinds: { olut: "🍺 Olut, siideri tai lonkero", viini: "🍷 Viini", kuohu: "🥂 Kuohuviini", vakeva: "🥃 Väkevä", muu: "🍹 Muu (sekoitus, valmisjuoma…)" },
    name_prompt: "Kirjoita tuotteen nimi, esim. <code>Lapin Kulta IVA</code>.{current}",
    name_error: "Nimen pitää olla 1–60 merkkiä.",
    amount_prompt:
      "Kirjoita yhden tölkin tai pullon koko ja alkoholiprosentti, esim. <code>33cl 4.5%</code> tai <code>0,5l 5.3</code>.{current}",
    amount_error: "En ymmärtänyt. Kirjoita koko ja prosentti, esim. <code>33cl 4.5%</code>.",
    size_error: "Koon pitää olla 1 cl – 5 l.",
    abv_error: "Alkoholiprosentin pitää olla 1–99 %.",
    no_serving: "Tästä ei saa järkevän kokoista annosta. Tarkista koko ja prosentti.",
    kcal_prompt:
      "Jos pakkauksessa on energiamäärä, kirjoita se kilokaloreina 100 millilitraa kohden, esim. <code>43</code>. Muuten paina Ohita.{current}",
    kcal_error: "Kirjoita kilokalorit 100 ml:aa kohden numerona (0–999), tai paina Ohita.",
    current: "\n\nNyt: <b>{value}</b>",
    saved: "Tuote tallennettu. Viivakoodi <code>{ean}</code> avaa sen nyt kaikille.",
    updated: "Tuote päivitetty.",
    not_allowed: "Vain tuotteen lisääjä tai ylläpitäjä voi muuttaa sitä.",
    in_catalogue: "Viivakoodi <code>{ean}</code> löytyy Alkon valikoimasta, joten sille ei voi lisätä omaa tuotetta.",
    too_many: "Olet lisännyt jo {max} tuotetta, enempää ei voi lisätä. Ylläpitäjät voivat vahvistaa tunnuksesi, jolloin rajaa ei ole.",
    full: "Tuotteita on lisätty jo niin paljon, ettei uusia voi lisätä juuri nyt. Kerro ylläpitäjille.",
    gone: "Tuotetta ei enää ole. Lue viivakoodi uudelleen.",
    delete_confirm: "Poistetaanko viivakoodin <code>{ean}</code> tuote <b>{name}</b> kaikilta? Jo merkityt juomat säilyvät.",
    deleted: "Tuote poistettu.",
    details: "{kind} · {abv} %",
    added_by_users: "Käyttäjän lisäämä tuote, ei Alkon valikoimassa. Viivakoodi <code>{ean}</code>",
    kind_names: { olut: "Olut, siideri tai lonkero", viini: "Viini", kuohu: "Kuohuviini", vakeva: "Väkevä", muu: "Muu" },
    // "Ilmoita virheestä": for everyone who can't edit the product themselves.
    report_button: "⚠️ Ilmoita virheestä",
    title_report: "Ilmoita virheestä",
    report_prompt:
      "Mikä tuotteessa <b>{name}</b> (viivakoodi <code>{ean}</code>) on vialla? Kirjoita lyhyesti, esim. <code>prosentti on 5,5 eikä 4,5</code>. Viesti menee ylläpitäjille, jotka korjaavat tuotteen.",
    report_error: "Kirjoita viesti, enintään 300 merkkiä.",
    report_sent: "Kiitos! Ilmoitus lähetettiin ylläpitäjille.",
    report_too_many: "Sinulla on jo monta käsittelemätöntä ilmoitusta. Kokeile uudelleen, kun ylläpitäjät ovat käsitelleet niitä.",
    report_admin:
      "⚠️ <b>Virheilmoitus käyttäjän lisäämästä tuotteesta</b>\n\n<b>{name}</b>\n{kind} · {size} cl · {abv} %\nViivakoodi <code>{ean}</code>\n\n{rest}",
    report_admin_page: "Lue viesti, korjaa tuote ja kuittaa ilmoitus ylläpitosivulla:\n{link}",
    // Without the website there is no admin page to read it on.
    report_admin_message: "<b>Viesti:</b> {message}\n\nKorjaa tuote skannaamalla viivakoodi botille.",
    // To the admins when someone can't add more (at most once a day per person; see limitNotice).
    limit_admin:
      "🔒 <b>{name}</b> yritti lisätä viivakoodituotteen, mutta hänellä on jo {count} tuotetta, eli raja on täynnä.\n\nJos hänen tuotteensa ovat kunnossa, vahvista hänet ylläpitosivulla, niin rajaa ei ole.{link}",
    full_admin:
      "🔒 <b>Käyttäjien lisäämiä tuotteita on {count}</b>, eli yhteisraja on täynnä: vain ylläpitäjät ja vahvistetut lisääjät voivat lisätä uusia.\n\nKäy tuotteet läpi ylläpitosivulla.{link}",
    admin_link: "\n{link}",
    // To the person, in private, when an admin verifies them.
    verified_user:
      "✅ <b>Tunnuksesi on vahvistettu!</b>\n\nYlläpitäjä vahvisti sinut viivakoodituotteiden lisääjäksi, joten voit nyt lisätä tuotteita ilman määrärajaa. Kiitos hyvistä tuotteista!",
  },

  asetukset: {
    button: E.gear + " Asetukset",
    title: "Asetukset",
    on_select: "Asetuksista voit muokata tunnustasi, valita kielen, ladata tietosi tai poistaa tunnuksesi.",
    muokkaa: {
      button: E.person + " Muokkaa tunnusta",
      on_select:
        "Voit muokata tässä tunnuksesi painoa, pituutta ja sukupuolta sekä vaihtaa nimimerkin.\n\nNykyiset tiedot:\n<b>Nimimerkki:</b> {name}\n<b>Paino:</b> {weight}kg\n<b>Pituus:</b> {height}cm\n<b>Sukupuoli:</b> {gender}\n<b>Käyttäjä luotu:</b> {created}",
      paino: { button: E.scale + " Muokkaa painoa", on_select: "<b>Paino nyt:</b> {weight}kg\n\nSyötä uusi painosi kokonaislukuna.", changed: "Paino muutettu!" },
      pituus: { button: E.ruler + " Muokkaa pituutta", on_select: "<b>Pituus nyt:</b> {height}cm\n\nSyötä uusi pituutesi kokonaislukuna.", changed: "Pituus muutettu!" },
      sukupuoli: {
        button: E.female + E.male + " Muokkaa sukupuolta",
        on_select: "<b>Sukupuoli nyt:</b> {gender}\n\nValitse uusi biologinen sukupuolesi alta:",
        changed: "Sukupuoli muutettu!",
      },
      weight_error: "Painon pitää olla kokonaisluku ja ala- ja ylärajat ovat 20kg ja 250kg.",
      height_error: "Pituuden täytyy olla kokonaisluku ja ala- ja ylärajat ovat 120cm ja 240cm.",
    },
    nimi: {
      button: E.refresh + " Muuta nimeä",
      on_select:
        "<b>Nimi nyt:</b> {name}\n\nNimesi voi seurata Telegramia tai Discordia, tai voit kirjoittaa oman. Se näkyy verkkoryhmissä ja omissa kuvaajissasi. Telegram- ja Discord-ryhmissä näkyy aina nimesi kyseisellä alustalla.",
      follow: "{platform}: {name}",
      own: "Oma nimi",
      prompt: "Kirjoita uusi nimesi (2–32 merkkiä).",
      error: "Nimen pitää olla 2–32 merkkiä, eikä se voi alkaa @-merkillä.",
      follows: "Nimesi on nyt <b>{name}</b> ja pysyy samana kuin palvelussa {platform}.",
      typed: "Nimesi on nyt <b>{name}</b>.",
    },
    kuvaaja: {
      button: E.chart + " Kuvaajan nimi: {choice}",
      on_select:
        "Valitse, mikä nimi näkyy /kuvaaja-kuvaajissa.\n\n<b>Oikea nimi:</b> {full}\n<b>Käyttäjänimi:</b> {username}\n\nNyt valittuna: {now}. Jos käyttäjänimeä ei ole, näytetään oikea nimi.",
      full: "oikea nimi",
      username: "käyttäjänimi",
      changed: "Kuvaajan nimi muutettu!",
    },
    tiedotteet: {
      button: E.megaphone + " Tiedotteet",
      on_select:
        "Tiedotteissa kerrotaan Bläkkiskilin isoista muutoksista. Kun tiedotteet viesteinä ovat päällä, lähetän ne sinulle viestinä: Telegramiin, Discordin yksityisviestinä tai selaimen ilmoituksena, jos olet ottanut ilmoitukset käyttöön. Pois päältä näet ne vasta, kun seuraavan kerran käytät bottia tai verkkosivua.\n\nVaroitukset tunnuksestasi, kuten ennen kuin käyttämätön tunnus poistetaan, tulevat joka tapauksessa.\n\nTiedotteet viesteinä: <b>{now}</b>",
      on: "päällä",
      off: "pois",
      turn_on: "Lähetä tiedotteet viesteinä",
      turn_off: "Älä lähetä tiedotteita viesteinä",
      turned_on: "Tiedotteet tulevat nyt viesteinä.",
      turned_off: "Tiedotteita ei enää lähetetä viesteinä.",
    },
    data: { button: E.inbox + " Lataa tietoni" },
    vanhat: {
      button: E.trash + " Vanhat juomat",
      on_select:
        "Voin poistaa vanhat juomasi automaattisesti, myös myöhemmin tuodut. Samalla poistuvat saman ajan alkometrimittaukset ja aamujen merkinnät.\n\nVanhojen juomien poisto: <b>{now}</b>",
      off: "pois",
      older: "yli {age} vanhat",
      choose: "Poista yli {age} vanhat",
      months: "{n} kuukautta",
      years: "{n} vuotta",
      counts: "juomia {drinks}, mittauksia {readings}, aamujen merkintöjä {mornings}",
      confirm:
        "Poistetaanko yli {age} vanhat juomat, mittaukset ja aamujen merkinnät nyt ja jatkossa automaattisesti?\n\nNyt poistuu: <b>{counts}</b>. Niitä ei voi palauttaa. Vanhat vuosikatsaukset tyhjenevät, ja kalibroitu malli voi vaihtua oletusmalliin.",
      turned_on: "Valinta tallennettu. Poistettiin: {counts}.",
      turned_off: "Vanhoja juomia ei enää poisteta automaattisesti.",
      turn_off: "Älä poista vanhoja",
    },
    nimettomyys: {
      button: E.tv + " Näkyminen näytöillä",
      on_select:
        "Ryhmän näyttölinkillä ryhmäläisten nimet ja promillet saa esimerkiksi tv:hen tai muulle yhteiselle näytölle. Voit näkyä siellä nimellä <b>Nimetön 1, 2, …</b>, jolloin promillesi näkyvät silti, tai jättää itsesi kokonaan pois näytöiltä. Ryhmäläiset näkevät nimesi ja promillesi joka tapauksessa esim. /promillet-komennolla.\n\nValinta on ryhmäkohtainen, eikä siitä kerrota ryhmään. Napauta ryhmää vaihtaaksesi: nimellä → nimettömänä → ei näytöillä.",
      none: "Et ole vielä missään ryhmässä. Sano ryhmässä /moro.",
      hidden: E.hidden + " {name}: nimettömänä",
      absent: E.absent + " {name}: ei näytöillä",
      shown: E.person + " {name}: nimellä",
      unnamed: "Nimeämätön ryhmä",
    },
    linkit: {
      button: E.link + " Yhdistetyt palvelut",
      on_select:
        "Voit käyttää samaa tunnusta useammasta palvelusta (esim. Telegram ja Discord). Tunnukseesi on yhdistetty:\n{list}\n\nYhdistä uusi palvelu luomalla koodi ja lähettämällä se toisen palvelun Bläkkiskili-botille.",
      item: "- {platform}",
      item_current: "- {platform} (tämä)",
      create: E.key + " Luo yhdistämiskoodi",
      code:
        "Yhdistämiskoodisi on <code>{code}</code>\n\nLähetä toisen palvelun Bläkkiskili-botille viesti <code>/yhdista {code}</code>. Koodi toimii kerran ja vanhenee {minutes} minuutissa. Älä anna koodia muille: sillä pääsee tunnukseesi.",
      unlink: "Irrota {platform}",
      unlink_confirm:
        "Irrotetaanko {platform} tunnuksestasi? Tietosi säilyvät, mutta et voi käyttää tunnusta sieltä ennen kuin yhdistät sen uudelleen.",
      unlinked: "{platform} irrotettu.",
    },
    poista: {
      button: E.trash + " Poista tunnus",
      on_select:
        "Olet poistamassa tunnuksesi. Hyväksymällä poistat kaiken sinuun liittyvän tiedon Bläkkiskilin tietokannasta eikä sinua enää ole mahdollista listata missään listauksissa.\n\nVoit ladata tietosi ensin talteen komennolla /data.\n\nOletko varma, että haluat poistaa tunnuksesi?",
      double_confirm: "Oletko aivan varma? Kaikki tietosi <b>poistetaan</b> jos klikkaat kyllä.",
      canceled: "Peruit tunnuksen poistamisen.",
      deleted: "Kaikki tietosi on nyt poistettu. Rippaa rauhassa.",
    },
  },

  register: {
    button: E.star + " Luo tunnus",
    title: "Luo tunnus",
    pick_language:
      "Valitse kieli ja paina sitten <b>Luo tunnus</b>.",
    on_select:
      "Tarvitset tunnusta käyttääksesi suurinta osaa botin ominaisuuksista. Alkoholilaskuria varten tarvitsen seuraavat tiedot: paino, pituus ja sukupuoli.\n\nAloita syöttämällä painosi kilogrammoissa ja kokonaislukuna:",
    weight_error: "Syötä paino uudelleen. Painon pitää olla kokonaisluku ja ala- ja ylärajat ovat 20kg ja 250kg.",
    height: "Paino syötetty. Syötä seuraavaksi pituus senttimetreissä:",
    height_error: "Syötä pituus uudelleen. Pituuden täytyy olla kokonaisluku ja ala- ja ylärajat ovat 120cm ja 240cm.",
    gender: "Pituus syötetty. Valitse seuraavaksi biologinen sukupuoli:",
    terms: "Sukupuoli syötetty.\n\n{terms}\n\nOletko lukenut ja hyväksynyt käyttöehdot?",
    terms_rejected: "Lue käyttöehdot ja hyväksy ne, ennen kuin voit käyttää muita komentoja.",
    updated: "Olet jo rekisteröitynyt. Tiedot päivitetty.",
    created:
      "Moikka {name}! Tunnuksesi luotiin onnistuneesti. Muista, että kaikki antamani luvut ovat vain arvioita, eikä niihin voi täysin luottaa.\n\nJa eikun juomaan!",
  },

  // The private menu's Web (node w) and the web groups under it (g).
  verkko: {
    button: E.web + " Web",
    title: "Web",
    on_select: "Avaa Bläkkiskilin verkkosivu, tai katso verkkoryhmiesi promillet tässä valitsemalla <b>Ryhmät</b>.",
    open: E.web + " Avaa sivusto",
  },
  ryhmat: {
    button: E.people + " Ryhmät",
    title: "Ryhmät",
    on_select: "Valitse verkkoryhmä, niin näet sen jäsenten promillet. Telegram- ja Discord-ryhmien promillet näet ryhmässä komennolla /promillet.",
    none: "Et ole missään verkkoryhmässä. Telegram- ja Discord-ryhmien promillet näet ryhmässä komennolla /promillet.",
  },

  tilastoja: {
    button: E.chart + " Tilastoja",
    title: "Tilastoja",
    on_select:
      "Valitse tarkasteltava tilasto alla olevista valikoista. <b>Kulutus</b> kertoo sinulle kokonaiskulutuksestasi lukuja ja <b>Otinko</b> listaa viimeisen 3 päivän aikana tilastoidut juomat.",
    kulutus: {
      button: "Kulutus",
      text: "Olet <b>{day_count}</b> päivän aikana tuhonnut <b>{grams}</b> grammaa alkoholia, joka vastaa <b>{standard_drinks}</b> annosta. Keskimäärin olet juonut <b>{avg}</b> annosta per päivä.",
      energy: "\n\nJuomissa oli energiaa noin <b>{kcal}</b> kcal.{unknown}",
      hint: "\n\nJos haluat tietää lähiajan kulutuksesi, kirjoita tarkasteltavien päivien määrä numerona.",
      days: (n: number) => `${n} päivää`,
    },
    otinko: { button: "Otinko", text: "Viimeisen kolmen vuorokauden tapahtumat:\n\n{list}" },
  },

  import: {
    button: E.inbox + " Tuo vanhat tiedot",
    title: "Tuo vanhat tiedot",
    intro:
      "Voit tuoda tiedot vanhasta Bläkkisvuohesta. Lataa ne vanhasta botista komennolla /data ja lähetä tänne saamasi tiedostot <b>user.csv</b>, <b>drinks.csv</b> ja halutessasi <b>groups.csv</b>. Tämän botin /data-komennon tai verkkosivun zip-paketti käy sellaisenaan.\n\nTarkistan, että tiedostot ovat sinun: ne käyvät vain samalle Telegram-tilille, jolla ne ladattiin.\n\n{terms}\n\nOletko lukenut ja hyväksynyt käyttöehdot?",
    send_files: "Kiitos! Lähetä nyt tiedostot (user.csv, drinks.csv, groups.csv) tai zip-paketti tähän keskusteluun. Voit lähettää ne yhdessä tai erikseen. Lopeta komennolla /start.",
    not_in_flow: "Jos haluat tuoda vanhat tietosi, aloita komennolla /tuo.",
    user_created: "Tunnus luotu vanhoilla tiedoilla (paino, pituus, sukupuoli).",
    user_updated: "Tunnuksen tiedot päivitetty vanhoilla tiedoilla (paino, pituus, sukupuoli).",
    drinks: "Juomahistoria tuotu: {inserted} juomaa lisätty, {duplicates} oli jo tallessa, {invalid} virheellistä riviä ohitettu.",
    groups: "{groups} ryhmäjäsenyyttä tallennettu. Pääset ryhmän listauksiin automaattisesti, kun ryhmässä käytetään uutta bottia ensimmäisen kerran.",
    waiting_for_user: "Sain tiedoston, mutta tarvitsen ensin user.csv-tiedoston, jotta voin luoda tunnuksesi. Tallennan tämän siihen asti.",
    not_yours: "Tiedosto ei ole sinun: se on ladattu eri Telegram-tilillä. Mitään ei tuotu.",
    unknown_format: "En tunnistanut tiedostoa. Lähetä vanhan Bläkkisvuohen /data-komennolla ladattu user.csv, drinks.csv tai groups.csv, tai zip-paketti, jossa ne ovat.",
    empty: "Tiedosto on tyhjä.",
    invalid_profile: "user.csv:n tiedot (paino, pituus tai sukupuoli) eivät kelpaa. Luo tunnus käsin valitsemalla Luo tunnus, ja tuo sitten drinks.csv.",
    no_account: "Luo ensin tunnus (tai lähetä user.csv), niin voin tuoda juomat.",
    parse_error: "Tiedoston lukeminen epäonnistui. Onko se varmasti CSV-tiedosto?",
    barcodes: "barcodes.csv:tä ei tarvitse tuoda: lisäämäsi viivakoodituotteet ovat jo botissa kaikkien käytössä.",
    reports: "product_reports.csv:tä ei voi tuoda: se listaa vain virheilmoitukset, joita ylläpitäjät eivät ole vielä käsitelleet.",
    too_big: "Tiedosto on liian suuri.",
    bad_zip: "Zip-paketti ei auennut. Onko se ehjä?",
    nothing_to_import: "Paketissa ei ollut tuotavia tiedostoja (user.csv, drinks.csv tai groups.csv).",
  },

  /** What's new (src/changelog.ts): the website's /changelog and the bots' Help → Mitä uutta. */
  changelog: {
    button: "Mitä uutta",
    title: "Mitä uutta",
    intro: "Bläkkiskilin tärkeimmät muutokset, uusin ensin. Suluissa olevista linkeistä näet muutoksen koodin GitHubissa.",
    more: "\n\nKaikki muutokset: {url}",
    kinds: { new: "Uutta", better: "Parannettu", fixed: "Korjattu" },
  },
  help: {
    button: E.info + " Help",
    title: "Help",
    on_select: "Missä tarvitset apua?",
    /** The website's /help opens with its own part; the bot's texts follow, under `bot_title` and web_note. */
    site: {
      title: "Näin pääset alkuun",
      text:
        "<b>Mikä Bläkkiskili on?</b>\nKirjaat juomasi, ja Bläkkiskili arvioi niistä promillesi: paljonko niitä on nyt ja milloin arvio on nollassa. Arvio lasketaan painostasi, pituudestasi ja sukupuolestasi. Se ei ole mittaus, joten älä päättele siitä, voitko ajaa.\n\n<b>Miten kirjaan juoman?</b>\nAvaa <b>Juo</b> ja napauta valmista juomaa, hae Alkon tuotetta nimellä, lue viivakoodi kameralla tai kirjoita juoman koko ja vahvuus kohtaan <b>Oma juoma</b>. Etusivun arvio nousee vähitellen, kun alkoholi imeytyy.\n\n<b>Unohdin kirjata juoman, mitä nyt?</b>\nValitse Juo-sivun kohdasta <b>Milloin</b>, milloin joit sen. Jo kirjatun juoman aikaa voit muuttaa Päiväkirjassa juoman ⋯-valikosta, ja samasta valikosta juoman voi poistaa.\n\n<b>Entä jos tuotetta ei löydy?</b>\nHaussa ovat Alkon tuotteet. Muut, esimerkiksi kaupan oluet, voit kirjata valmiina juomana tai koon ja vahvuuden mukaan. Jos luet viivakoodin, jota ei tunneta, voit lisätä tuotteen kaikkien käyttöön.\n\n<b>Miten saan kaverit samaan kuvaajaan?</b>\nLuo ryhmä Ryhmät-sivulla ja lähetä kavereille ryhmän sivulta pikakutsu. Ryhmän jäsenet näkevät toistensa nimet, promillearviot ja annosten määrät. Ryhmän sivulla valitset myös, näytkö ryhmän näytöillä nimelläsi, nimettömänä vai et lainkaan.\n\n<b>Miten saan tietoni tai poistan ne?</b>\nAsetuksissa kohdassa <b>Tietosi</b> voit ladata kaikki tietosi ja poistaa tunnuksesi.",
    },
    bot_title: "Telegram-botti",
    web_note:
      "Loput tästä ohjeesta kertoo Telegram-botista ja on sama kuin botin Help-valikossa. Komennot, kuten /data tai /nimeton, kirjoitetaan botille: verkkosivulla samat toiminnot löytyvät Juo-, Päiväkirja-, Ryhmät- ja Asetukset-sivuilta.",
    /** The website's /help: the heading of the about text. */
    about_title: "Tietoa",
    general: {
      button: "Yleistä",
      title: "Help: Yleistä",
      text:
        "Bläkkiskili auttaa arvioimaan alkoholin määrää veressä eli promilleja. Botille tilastoidaan juomia sitä mukaa, kun niitä juodaan, ja botti laskee juoduista juomista promillet, palamisen huomioon ottaen. Lisäksi botin voi lisätä ryhmään ryhmätilastoja varten.\n\n<b>Käyttö</b>\n\nBotin käyttäminen on yksinkertaista. Juodut juomat tilastoidaan /start-valikosta (tai pikakomennoilla, ks. /komennot) ja botti laskee promillemäärän heti. Botin käyttö <b>vaatii tunnuksen</b> luomisen, jotta promillejen arviointi olisi mahdollisimman tarkkaa.\n\n<b>Juoman haku</b>\n\nJuoma löytyy Alkon valikoimasta nimellä (Juo-valikon Hae Alkosta) tai viivakoodilla: lähetä minulle kuva tuotteen viivakoodista tai kirjoita viivakoodin numerot.\n\n<b>Kieli</b>\n\nBotin kielen voi vaihtaa englanniksi tai ruotsiksi asetuksista (Asetukset → 🌐 Kieli · Language · Språk). Ryhmissä botti puhuu aina suomea, koska viestit ovat siellä kaikille.",
    },
    faq: {
      button: "FAQ",
      title: "FAQ",
      on_select: "Valitse yksi ala-aiheista:",
      juominen: {
        button: "Juominen",
        title: "FAQ: Juominen",
        text:
          "<b>Kannattaako juoma merkata avatessa vai viimeistellessä?</b>\nJuomat kannattaa merkata silloin, kun ne avaa. Promillearvioinnissa oletetaan juoman imeytyvän 99-prosenttisesti 30 minuutissa. Lisäksi avatessa juoman muistaa merkata paremmin.\n\n<b>Kuinka tarkka promillejen arviointi on?</b>\nSe on suuntaa antava. Noin 1.5‰ jälkeen laskukaava alkaa heittää enemmän. Laskenta on sama kuin alkuperäisessä Bläkkisvuohessa.\n\n<b>Mikä on annos?</b>\nYksi annos on 12 grammaa puhdasta alkoholia, suomalainen mitta: esimerkiksi 33 cl olutta (4,7 %), 12 cl viiniä tai 4 cl väkevää (40 %). Muualla mitta on eri: Yhdysvalloissa annos on 14 g ja Isossa-Britanniassa yksikkö 8 g.",
        // The bot's own ways; the website's are in `site`.
        bot: "\n\n<b>Unohdin lisätä juomat, mitä nyt?</b>\nKäytä /jalkikellotus-komentoa, tai /start-valikosta löytyvää Jälkikellotus-nappulaa.\n\n<b>Voinko hakea juoman viivakoodilla?</b>\nVoit. Lähetä minulle privaviestinä kuva Alkon tuotteen viivakoodista tai kirjoita viivakoodin numerot, niin avaan tuotteen ja voit merkitä juoman suoraan. Vain viivakoodin numero lähetetään Alkometriikalle, ei mitään sinuun liittyvää. Vanhoja, Alkon valikoimasta poistuneita tuotteita ei välttämättä löydy.\n\n<b>Entä tuotteet, joita Alko ei myy?</b>\nJos Alko ei tunne viivakoodia (esimerkiksi kaupan oluet ja siiderit), voit lisätä tuotteen itse: nimi, koko ja vahvuus. Lisätty tuote avautuu samalla viivakoodilla kaikille käyttäjille. Tuotteet tallennetaan vain tähän bottiin, ei Alkometriikalle. Jos jonkun muun lisäämässä tuotteessa on virhe, paina tuotteen kohdalla <b>Ilmoita virheestä</b>, niin ylläpitäjät korjaavat sen.",
        // With the website on.
        web: "\n\n<b>Entä jos minulla ei ole yhteyttä?</b>\nKirjaa juomat verkkosivulla: se aukeaa ilman yhteyttäkin, jos olet kirjautunut sille aiemmin samalla laitteella, ja juomat tallentuvat oikeilla kellonajoilla. Minulle lähetetty viesti saa ajan vasta, kun se lähtee puhelimestasi.",
      },
      ryhmat: {
        button: "Ryhmät",
        title: "FAQ: Ryhmät",
        text:
          "<b>Miten voin liittyä ryhmään tai poistua ryhmästä?</b>\nKirjoita ryhmässä /moro, jos haluat liittyä ryhmään. Kirjoita /poistu, jos haluat poistua ryhmästä. Jos lähdet Telegram-ryhmästä tai sinut poistetaan sieltä, sinut poistetaan myös ryhmän listauksista (isoissa ryhmissä varmasti vain, jos botti on ryhmän ylläpitäjä). Ryhmään liittyneenä sinun promilletasosi näkyy esim. /promillet-komennolla.\n\n<b>Toin vanhat tietoni, pitääkö sanoa /moro uudestaan?</b>\nEi tarvitse, jos toit myös groups.csv-tiedoston: sinut lisätään automaattisesti niihin vanhoihin ryhmiisi, joissa olet yhä mukana, kun niissä käytetään uutta bottia.\n\n<b>Miksi /kuvaaja -kuvassa kaikkien promillet laskee samaa tahtia?</b>\nPromillet kuvaavat alkoholin osuutta koko kehon verestä. Alkoholi palaa elimistössä nopeammin painavammilla ihmisillä, mutta veren määrä kehossa on tällöin myös suhteessa noin saman verran korkeampi. Tällöin promillejen väheneminen kehossa on kaikilla ihmisillä jotakuinkin sama.\n\n<b>Mitä /yhteenveto kertoo?</b>\nIllan yhteenveto seuraavaksi aamuksi: kuvaaja, juomien ja annosten määrä, vilkkain tunti ja, jos juojia oli vähintään kolme, juomat, joita ainakin kaksi heistä joi (ei sitä, kuka joi mitäkin). Ilta alkaa klo 12 ja jatkuu seuraavaan päivään klo 12. Ennen klo 18 komento kertoo edellisestä illasta, klo 18 alkaen kuluvasta.\n\n<b>Tallentaako Bläkkiskili ryhmän viestit?</b>\n<b>Ei tallenna.</b> Botti näkee ryhmässä vain sille osoitetut komennot.",
        // Added while the website (and so event screens) is on.
        web: "\n\n<b>Voinko piilottaa nimeni näyttölinkistä?</b>\nVoit. Ryhmän näyttölinkillä ryhmäläisten nimet ja promillet saa esimerkiksi tv:hen tai muulle yhteiselle näytölle. Lähetä minulle privaviestinä /nimeton, niin voit valita ryhmäkohtaisesti, näytkö siellä nimellä Nimetön 1, 2, … (promillesi näkyvät silti) vai et lainkaan. Valinnasta ei kerrota ryhmään, ja sen voi tehdä myös verkkosivulla ryhmän sivulla.\n\n<b>Näenkö verkkoryhmäni promillet botissa?</b>\nNäet. Lähetä minulle privaviestinä /start ja valitse <b>Web</b> ja <b>Ryhmät</b>. Siellä ovat ryhmät, jotka on luotu verkkosivulla.",
      },
      koodi: {
        button: "Koodi",
        title: "FAQ: Koodi",
        text:
          "<b>Miten Bläkkiskili on koodattu?</b>\nBläkkiskili on kirjoitettu TypeScriptillä Bun-ajoympäristöllä ja grammY-kirjastolla, tietokantana SQLite. Se perustuu Joonas Ulmasen (@ultsi) alkuperäiseen Bläkkisvuoheen (https://gitlab.com/ultsi-projects/blakkisvuohi), mutta ei ole sen tekijän ylläpitämä. Bläkkiskili on lisensoitu GPLv3:lla tai sen uudemmalla versiolla.{source}{version}{maintainer}",
      },
    },
    privacy: {
      button: "Yksityisyys",
      title: "Help: Yksityisyys",
      // With the website on, the bots show this summary and link to the whole text on /privacy (a
      // layered notice). It keeps what must be said up front: the controller, the legal basis and
      // the rights, the right to complain included. Say nothing here the whole text doesn't.
      summary:
        "<b>Rekisterinpitäjä</b>\n{controller}\n\n<b>Lyhyesti</b>\n- Promilleja varten tallennetaan paino, pituus, sukupuoli ja kellottamasi juomat, sekä nimimerkkisi ja tunnisteesi (paino, pituus, sukupuoli, nimet ja tunnisteet salattuina)\n- Ryhmät, joihin liityt (/moro), näkevät nimesi, promillearviosi ja annostesi määrän. Alkometrimittauksesi ja aamujen merkinnät näkyvät vain sinulle\n- Alkoholinkäyttöä koskevat tiedot ovat terveystietoja, joten käsittely perustuu nimenomaiseen suostumukseesi (tietosuoja-asetus, 6 art. 1 a ja 9 art. 2 a), jonka annat hyväksymällä käyttöehdot. Voit perua sen poistamalla tunnuksesi\n- Tiedot säilyvät, kunnes poistat ne tai tunnuksesi.{retention}\n- Palvelin on Suomessa, ja salatut varmuuskopiot ovat EU:ssa\n\n<b>Oikeutesi</b>\n/tiedot antaa kaikki tallennetut tietosi, ja Asetukset → Poista tunnus poistaa ne heti. Oikaisua tai käsittelyn rajoittamista voit pyytää ylläpitäjältä. Voit myös tehdä valituksen tietosuojavaltuutetun toimistolle (tietosuoja.fi).\n\n<b>Koko tietosuojaseloste</b>\n{url}",
      // Without the website, the whole text in pages.
      prev: "« Edellinen",
      next: "Seuraava »",
      command_usage:
        "\n\n<b>Botin komentotilastot</b>\nKomennoista tilastoidaan vain nimi ja käyttökertojen määrä, ei käyttäjää, ryhmää, komennolle annettuja tietoja tai viestin sisältöä. Erikseen ryhmän kohdalle merkitään illat, joina ryhmässä on käytetty botin ryhmäkomentoa tai avattu ryhmän sivu tai näyttö: vain päivämäärä, ei sitä, kuka käytti tai mitä, kunnes ryhmä poistetaan.\n\nSamoin valmiista tuotehauista (lähetetty hakusana tai valittu hakutulos) ja viivakoodihauista lasketaan päiväkohtaiset määrät sen mukaan, missä haku tehtiin ja mikä sen lopputulos oli, mutta ei hakusanaa, viivakoodia tai käyttäjää.\n\nAPI-avaimilla tehdyistä pyynnöistä lasketaan päiväkohtaiset määrät sen mukaan, mitä pyydettiin (esimerkiksi promillearvio) ja onnistuiko se, mutta ei avainta tai käyttäjää. Ylläpitäjät näkevät myös, kuinka monta avainta on ja kuinka moni tunnus on käyttänyt niitä viime aikoina, mutta eivät sitä, ketkä.\n\nYlläpitäjät näkevät myös eniten kirjatut juomat nimen ja kirjausten määrän mukaan, mutta vain juomat, joita vähintään kolme eri käyttäjää on kirjannut, eivätkä sitä, kuka ne joi.\n\nYlläpitäjät näkevät juomakirjauksista ja liittymispäivistä lasketut yhteismäärät siitä, kuinka moni on kirjannut juomia ja palannut myöhemmin ja kuinka moni ryhmä on käytössä, mutta eivät sitä, ketkä tai minkä nimiset ryhmät. Uusia käyttäjiä eniten tuoneista ryhmistä näkyvät vain alusta, luontikuukausi ja määrät. Kun tunnus poistetaan, tallennetaan vain poistettujen tunnusten määrä liittymis- ja poistokuukauden mukaan.",
      text:
        "<b>Rekisterinpitäjä</b>\n{controller}\n\n<b>Mitä tietoja kerätään?</b>\n- Telegramiin määritelty nimimerkki ja koko nimi sekä itse kirjoittamasi nimi, jos annat sellaisen (salattuna)\n- Tiiviste (HMAC) Telegram-tilisi ja muiden tunnukseen yhdistämiesi palveluiden tunnisteista, sekä tunnisteet salattuna viestien lähettämistä varten\n- Paino, pituus ja sukupuoli (salattuna)\n- Kieli, jolla botti ja sivusto puhuvat sinulle (suomi, englanti tai ruotsi): aluksi suomi, ja sen voi vaihtaa asetuksista. Jos se poikkeaa Telegramisi kielestä, botti asettaa keskustelullesi Telegramissa komentolistan tällä kielellä\n- Juomien alkoholimäärät, nimet (myös omien drinkkien) ja ajat, arvioitu energiamäärä ja Alkon tuotenumero, salaamatta\n- Suosikkijuomat (nimi, alkoholimäärä, energia ja mahdollinen tuotenumero)\n- Omat drinkit (nimi, osat ja niiden määrät, vahvuudet, energiat ja mahdolliset tuotenumerot sekä niistä laskettu alkoholi- ja energiamäärä; nimi ja osat salattuina). Reseptit näkyvät vain sinulle\n- Jos merkitset verkkosivulla, millainen olo oli juomisen jälkeisenä aamuna, merkintä (raikkaasta kamalaan) salattuna ja illan päivämäärä. Merkinnät näkyvät vain sinulle, eivät ryhmille, näyttölinkeillä tai ylläpidolle. Illan annokset ja promillehuippu lasketaan juomistasi, kun avaat sivun, eikä niitä tallenneta. Jos ohitat etusivun kysymyksen, se merkitään vain selaimesi tallennustilaan. Mitään ei kysytä ilmoituksella tai viestillä\n- Viivakoodihaussa Alkometriikalle (ja sen kautta Alkolle) lähetetään vain viivakoodin numero. Kuvia ei tallenneta\n- Jos lisäät viivakoodille tuotteen, jota Alko ei tunne, sen tiedot (viivakoodi, nimi, koko, vahvuus, energia) näkyvät kaikille, eikä niitä lähetetä Alkometriikalle. Tunnukseesi tallennetaan, että lisäsit sen, jotta voit muokata sitä. Ylläpitäjät näkevät lisääjän nimen ja voivat vahvistaa tunnuksen, jolloin lisäyksiä ei rajoiteta. Tuote jää muiden käyttöön, vaikka tunnuksesi poistetaan\n- Virheilmoitus käyttäjän lisäämästä tuotteesta tallennetaan tunnukseesi liitettynä ja viesti salattuna, kunnes ylläpitäjä käsittelee sen, enintään 90 päivää. Ylläpitäjät näkevät viestin ja tuotteen, mutta eivät ilmoittajaa\n- Jos ylläpitäjä rajoittaa tunnuksesi käyttöä väärinkäytön takia, tunnukseesi tallennetaan, mitä rajoitus koskee ja milloin se päättyy (syytä ei tallenneta). Tieto poistetaan, kun rajoitus päättyy\n- Tiivisteet ryhmiesi tunnisteista sekä ryhmien nimet salattuna (Telegram-ryhmän otsikko, joka päivitetään, kun bottia käytetään ryhmässä tai otsikko vaihtuu)\n\nRyhmien viestejä, puhelinnumeroa tai muita tietoja ei tallenneta.\n\n<b>Peruste ja säilytys</b>\nAlkoholinkäyttöä koskevat tiedot ovat terveystietoja, joten käsittely perustuu nimenomaiseen suostumukseesi (tietosuoja-asetus, 6 art. 1 a ja 9 art. 2 a), jonka annat hyväksymällä käyttöehdot. Voit perua sen poistamalla tunnuksesi.\n\nTiedot säilyvät, kunnes poistat ne tai tunnuksesi.{retention}\n\nJos jätät rekisteröitymisen tai muun botin kysymän vaiheen kesken, siihen asti kirjoittamasi tiedot säilyvät salattuina ja poistetaan noin vuorokauden kuluttua.\n\n<b>Voinko saada tai poistaa tietoni?</b>\nKyllä. /tiedot tai Asetukset → Lataa kaikki tiedot antaa kaikki tallennetut tietosi zip-paketissa selattavina sivuina ja JSON-tiedostoina. /data on vanhan Bläkkisvuohen kanssa yhteensopiva CSV-vienti.\n\nAsetukset → Poista tunnus poistaa kaiken sinuun liittyvän tiedon heti.\n\nOikaisua tai käsittelyn rajoittamista voit pyytää ylläpitäjältä. Voit myös tehdä valituksen tietosuojavaltuutetun toimistolle (tietosuoja.fi).\n\nAsetukset → Vanhat juomat: voit valita, että yli 14 kuukautta tai 2, 3 tai 5 vuotta vanhat juomasi, alkometrimittauksesi ja aamujen merkintäsi poistetaan automaattisesti muutaman päivän viiveellä. Valintasi tallennetaan.{calibration}{discord}{web}\n\n<b>Varmuuskopiot ja sijainti</b>\nPalvelin on Suomessa (UpCloud, Helsinki). Salatut varmuuskopiot ovat Cloudflaren EU-tallennustilassa (R2), ja poistetut tiedot häviävät niistäkin noin kolmessa kuukaudessa.",
    },
  },

  // The website's sign-in methods in the privacy text, each only when configured (Config.auth).
  privacy_logins: {
    methods: { telegram: "Telegramilla", discord: "Discordilla", google: "Googlella", microsoft: "Microsoftilla", github: "GitHubilla", passkey: "pääsyavaimella" },
    oidc: "\n\nKun kirjaudut {providers}, palvelu kertoo sivustolle vain tilisi tunnisteen, josta tallennetaan tiiviste (HMAC) kuten Telegram-tunnisteesta. Sähköpostiosoitettasi, nimeäsi tai kuvaasi ei pyydetä eikä tallenneta. {providers_subject} näkee, että kirjauduit Bläkkiskiliin.",
    discord: "\n\nKun kirjaudut Discordilla, Discord palauttaa profiilisi perustietoja. Sivusto käyttää niistä vain tilisi tunnistetta, tallentaa siitä tiivisteen (HMAC) sekä salatun kopion yhteystiedoksi mahdollista myöhempää Discord-yhteydenottoa varten; nimeäsi, kuvaasi tai sähköpostiosoitettasi ei tallenneta. Discord näkee, että kirjauduit Bläkkiskiliin.",
    github:
      "\n\nKun kirjaudut GitHubilla, sivusto ei pyydä mitään käyttöoikeuksia, ja GitHub palauttaa julkisen profiilisi tiedot. Sivusto käyttää niistä vain tilisi numerotunnistetta, josta tallennetaan tiiviste (HMAC) kuten Telegram-tunnisteesta; käyttäjänimeäsi, nimeäsi, kuvaasi tai sähköpostiosoitettasi ei tallenneta. GitHub näkee, että kirjauduit Bläkkiskiliin.",
    passkey: "\n\nPääsyavaimesta tallennetaan julkinen avain, sen tunniste sekä luonti- ja käyttöaika. Yksityinen avain pysyy laitteellasi tai salasanojen hallinnassasi.",
    account:
      "\n\nVerkkosivulla luodulle tunnukselle tallennetaan valitsemasi nimimerkki salattuna Telegram-nimen sijaan. Ilman {chat_logins} poistovaroitus voidaan lähettää selaimen ilmoituksena vain, jos olet ottanut ilmoitukset käyttöön asetuksista; muuten tällainen tunnus poistetaan ilman varoitusta, kun sitä ei ole käytetty {days} päivään.",
    /** Joins the sign-in methods' names ("Googlella tai Microsoftilla"). */
    or: " tai ",
    // {chat_logins}: the logins the warning can also reach by private message.
    chat_logins: { telegram: "Telegram-kirjautumista", both: "Telegram- tai Discord-kirjautumista" },
    account_forever: "\n\nVerkkosivulla luodulle tunnukselle tallennetaan valitsemasi nimimerkki salattuna Telegram-nimen sijaan.",
    local:
      "\n\nSivustoa voi käyttää myös ilman tunnusta. Silloin nimimerkki, paino, pituus, sukupuoli, juomat, suosikit ja omat drinkit tallennetaan vain selaimesi tallennustilaan tällä laitteella, eikä niistä lähetetä mitään palvelimelle. Tuotehaun hakusanat ja valitun tuotteen numero menevät palvelimelle, mutta niitä ei liitetä sinuun. Lisäksi lasketaan päiväkohtaisina määrinä ilman tietoa käyttäjästä, kuinka moni selain aloittaa käytön ilman tunnusta, käyttää sivustoa näin päivän aikana ja siirtää tietonsa tunnukseen. Selaimesi tallennustilaan merkitään vain, minä päivänä se on viimeksi laskettu. Jos selaimen tiedot tyhjennetään, tiedot häviävät. Jotkin selaimet, kuten Safari, voivat myös poistaa ne itse, jos sivustoa ei avata viikkoon. Kun siirrät tiedot verkkotunnukseen, juomat, suosikit ja omat drinkit lähetetään palvelimelle, ja ne poistetaan laitteelta, kun palvelin on ottanut ne vastaan. Mitä tunnus ei ota vastaan, jää laitteelle.",
  },

  // The privacy text's first paragraph: who the controller is. MAINTAINER is required in production
  // (config.ts), so the name is always there; the email and the Telegram handle, when set, are the contact.
  privacy_controller: {
    named: "Bläkkiskilin rekisterinpitäjä on sen ylläpitäjä {who}.",
    contact: " Tietosuoja-asioissa voit ottaa yhteyttä Telegramissa {handle}.",
    contact_email: " Tietosuoja-asioissa voit ottaa yhteyttä sähköpostitse {email}.",
    contact_both: " Tietosuoja-asioissa voit ottaa yhteyttä sähköpostitse {email} tai Telegramissa {handle}.",
    unnamed: "Bläkkiskilin rekisterinpitäjä on sen ylläpitäjä.",
  },

  // Added to the privacy text when the Discord bot is on (src/discord/), before the website part;
  // {user_install} with DISCORD_USER_INSTALL, {activity} when its Activity is on.
  privacy_discord:
    "\n\n<b>Discord</b>\nDiscord-botista tallennetaan samat tiedot kuin Telegramista: tiiviste (HMAC) Discord-tilisi tunnisteesta sekä tunniste salattuna, jotta botti voi lähettää sinulle yksityisviestejä (poistovaroitukset, tiedotteet ja ylläpidon viestit). Tiedotteet viesteinä voi kytkeä pois asetuksista. Jos yksityisviestit botilta eivät ole sallittuja, viesti jää tulematta.\n\nDiscord-käyttäjänimesi ja -näyttönimesi tallennetaan salattuina ja päivitetään, kun käytät bottia, liityt palvelimen ryhmään verkkosivulla tai jäsenyytesi tarkistetaan; palvelimien ryhmissä sinut näytetään niillä, vaikka tunnukseesi olisi yhdistetty Telegram.\n\nKun palvelimella sanotaan ensimmäisen kerran /moro, palvelimesta tulee ryhmä, kuten Telegram-ryhmästä: siihen tallennetaan tiiviste palvelimen tunnisteesta sekä tunniste ja palvelimen nimi salattuina. Jäsenyys tarkistetaan Discordilta, ja palvelimelta lähteneet poistetaan ryhmästä. Ryhmän listaukset ja kuvaajat näkyvät palvelimella kaikille kanavan lukijoille.\n\nDiscord näkee komennot, niihin antamasi tiedot ja botin vastaukset, koska ne kulkevat Discordin kautta.\n\nRyhmän jäsenen promillet voi katsoa palvelimella myös hänen nimensä valikosta (Promillet): kysyjä näkee saman rivin kuin ryhmän listauksessa, eikä mitään palvelimen jäsenestä, joka ei ole liittynyt ryhmään.\n\nDiscord kertoo Bläkkiskilille, kun sovellus lisätään palvelimelle tai Discord-tiliin tai poistetaan tililtä; tästä tallennetaan vain lisäysten ja poistojen määrä. Kun poistat Bläkkiskilin Discordin valtuutetuista sovelluksista, verkkosivun istunnot, joihin kirjauduit Discordilla, päättyvät.{user_install}{activity}",
  privacy_discord_user_install:
    "\n\nVoit lisätä Bläkkiskilin myös omaan Discord-tiliisi: silloin omat komentosi toimivat muillakin palvelimilla ja ryhmäkeskusteluissa. Niissä vastaukset näkyvät vain sinulle, eikä niistä tule ryhmiä.",
  privacy_discord_activity:
    "\n\nDiscord-aktiviteetti näyttää palvelimen ryhmän jäsenten nimet ja promillet kaikille, jotka avaavat sen äänikanavalla; näytöillä nimettömänä näkyvät jäsenet näkyvät nimellä Nimetön, ja näytöiltä poisjättäytyneet eivät näy lainkaan.\n\nAktiviteettia varten Bläkkiskili saa Discordilta vain tilisi tunnisteen tarkistaakseen, että olet aktiviteetissa. Sen tiiviste säilytetään aktiviteetin kirjautumisen ajan (tunnin), jotta voit lisätä aktiviteetista juomia omalle tunnuksellesi. Discord näkee aktiviteetin käytön, ja sivu kulkee Discordin palvelimien kautta.",

  // Part of privacy_web with GROUP_EVENTS.
  privacy_group_events:
    "\n\nHe voivat myös antaa ryhmän tapahtumalle alku- ja loppuajan. Jäsenet näkevät ajat ja voivat tallentaa ne kalenteriinsa, ja ryhmän näytöt näyttävät alkamisajan edellisen vuorokauden ajan. Jos ajan asettaja niin valitsee, ajat näkyvät myös kaikille, joilla on ryhmän pikakutsu, sen sivulla ja tulosteissa.\n\nTapahtuman jälkeen jäsenet näkevät koosteen, jossa on ilman nimiä juomien ja annosten määrä, juoneiden määrä, juomat tunneittain, vilkkain tunti ja juomat, joita vähintään kaksi on juonut. Siihen lasketaan nykyisten jäsenten juomat tapahtuman ajalta, myös ennen liittymistä kirjatut, ja se näytetään vain, jos vähintään kolme jäsentä on kirjannut juomia. Koostetta ei tallenneta, mutta jäsen voi jakaa siitä kuvan, jossa on ryhmän nimi. Ryhmän näytöt näyttävät koostetta kaksi tuntia tapahtuman jälkeen, ilman niiden jäsenten juomia, jotka eivät näy näytöillä lainkaan.",
  // Added to the privacy text when the website is on.
  privacy_web:
    "\n\n<b>Verkkosivu</b>\nVerkkosivulle kirjaudutaan {methods} tai botin /web-linkillä.{logins}\n\n<b>Botin sovellus Telegramissa (Mini App)</b>\nKun avaat sivuston Telegramissa botin sovelluksena (Mini App), kirjautuminen on automaattinen: Telegram antaa sivulle allekirjoitettuina Telegram-tilisi perustiedot (tunniste, nimi, käyttäjänimi ja kieli), joista kirjautumiseen käytetään vain tunnistetta. Jos luot tunnuksen sovelluksessa tai kirjautumalla sivustolle Telegramilla, siihen tallennetaan Telegram-nimimerkkisi ja koko nimesi salattuina kuten botissa; muuta näistä tiedoista ei tallenneta.\n\nSovelluksessa tiedostot (esimerkiksi tietojesi lataus) ladataan Telegramin kautta: palvelin pitää tiedoston muistissa enintään viisi minuuttia satunnaisen linkin takana, jonka Telegram hakee. Kun jaat kuvaajan Telegramiin sovelluksessa, botti lähettää kuvan Telegramille yksityiskeskusteluusi, poistaa sen sieltä heti ja valmistelee siitä viestin, jonka Telegram lähettää valitsemaasi keskusteluun.\n\nQR-koodin voi sovelluksessa lukea Telegramin omalla lukijalla: Telegram antaa sivulle vain koodin tekstin.\n\n<b>Istunto ja evästeet</b>\nKirjautumisesta tallennetaan istunto: satunnainen tunniste tiivistettynä, joka vanhenee 30 päivässä, jos sivustoa ei käytä, ja viimeistään 90 päivässä. Istuntoon merkitään myös, milloin viimeksi kirjauduit tai vahvistit kirjautumisesi ja millä pääsyavaimella, jos käytit sellaista. Vahvistus pyydetään ennen tietojen latausta, tunnuksen poistamista, kirjautumistapojen muuttamista ja API-avaimen luomista. Kun kirjautumistapa lisätään tai poistetaan, siitä lähetetään sinulle viesti. IP-osoitteita ei tallenneta levylle. Sivusto toimii Cloudflaren kautta, joka näkee liikenteen (esimerkiksi IP-osoitteesi) ja voi pitää siitä lokia.\n\nSivusto käyttää vain toimintaansa tarvittavia evästeitä: kirjautumiseen ja avatun näyttölinkin pitämiseen auki. Seurantaa tai mainoksia ei ole.\n\nViimeksi käyttämäsi kirjautumistapa pidetään vain selaimesi tallennustilassa, jotta se näytetään kirjautumissivulla ensimmäisenä, ja samoin sivuston kieli, jotta sivu aukeaa samalla kielellä ennen kirjautumista. Selaimesi tallennustilassa pidetään myös muita sivuston käyttöä helpottavia tietoja, esimerkiksi valitsemasi teema, näytön asetukset ja viimeksi avaamasi ryhmät, jotka unohdetaan, kun kirjaudut ulos.\n\n<b>API-avaimet</b>\nVoit luoda asetuksissa API-avaimen, jolla oma ohjelmasi voi lukea promillearviosi, juomasi (nimet, määrät ja ajat), suosikkisi ja osista tekemäsi drinkit, tai pelkän promillearviosi käyrineen, jos valitset niin. Jos sallit sen avainta luodessasi, sillä voi myös kirjata juomia tunnuksellesi ja perua kirjaamansa, lisätä ja poistaa suosikkeja tai lisätä uusia tuotteita kaikkien käyttöön. Muuta avaimella ei voi muuttaa tai poistaa, eikä se näytä ryhmiesi tietoja. Se, jolle annat avaimen, näkee nämä tiedot, kunnes avain vanhenee tai poistat sen.\n\nAvaimesta tallennetaan tiiviste, antamasi nimi salattuna, tieto siitä, mitä sillä saa lukea ja tehdä, sekä luonti-, vanhenemis- ja viimeisin käyttöaika. Se vanhenee viimeistään vuoden päästä, ja vanhentunut avain poistetaan 30 päivän kuluttua vanhenemisesta. Kun avain luodaan, siitä lähetetään sinulle viesti, samoin viikkoa ennen kuin käytetty avain vanhenee.\n\n<b>Asennettu sovellus ja käyttötilastot</b>\nJos asennat sivuston sovellukseksi (puhelimen aloitusnäytölle tai tietokoneelle), istuntoosi merkitään, milloin se viimeksi avattiin sovelluksena: ylläpito näkee siitä vain, kuinka moni tunnus käyttää asennettua sovellusta. Merkintä poistuu istunnon mukana.\n\nAsennuskehotteen näyttökerrat, valinnat ja asennukset lasketaan päiväkohtaisina määrinä ilman tietoa käyttäjästä.\n\nVuosikatsauksen luvut lasketaan juomistasi silloin, kun avaat sen, eikä niitä tallenneta; se, kuinka monesti oma tai ryhmän katsaus avataan, katsotaan loppuun ja jaetaan kuvana, lasketaan samoin päiväkohtaisina määrinä ilman tietoa käyttäjästä tai ryhmästä, ja selaimesi tallennustilaan merkitään vain, että olet nähnyt sen ja että se on jo laskettu.\n\nJos tulet sivustolle kirjautumattomana toisella sivustolla olevasta Bläkkiskilin linkistä (esimerkiksi Alkometriikan ilmoituksesta), käynti ja sen aikana luotu tunnus lasketaan samoin päiväkohtaisina määrinä ilman tietoa käyttäjästä. Tieto linkistä on mukana vain käynnin ja tunnuksen luomisen ajan, eikä sitä tallenneta tunnukseesi tai selaimeesi.\n\nSelaimesi mittaa, kuinka nopeasti sivusto avautui ja vastasi napautuksiin ja kuinka paljon sivu liikkui itsestään, ja lähettää luvut palvelimelle ilman tietoa käyttäjästä. Niiden mukana lähetetään vain sivun tyyppi, ei osoitetta, ja se, onko ikkuna puhelimen levyinen. Luvuista tallennetaan vain päiväkohtaisia määriä, esimerkiksi kuinka moni avaus kesti alle kaksi sekuntia.\n\nSe, minä päivinä olet käyttänyt sivustoa, ja milloin olet sulkenut kehotteen, pidetään vain selaimesi omassa tallennustilassa kehotteen ajoittamista varten, eikä sitä lähetetä palvelimelle.\n\n<b>Juomat laitteellasi</b>\nKirjaamasi juoma pidetään selaimesi tallennustilassa (juoma, kirjausaika ja satunnainen tunniste), kunnes se on saatu lähetettyä; jos yhteys puuttuu, se lähetetään, kun yhteys palaa. Tunniste tallennetaan juoman mukana, jotta samaa juomaa ei kirjata kahdesti, ja poistetun juoman pelkkä tunniste säilytetään enintään yhdeksän päivää, jotta juoma ei palaa päiväkirjaan. Odottavat juomat lähetetään vain samalle tunnukselle, ja ne poistetaan laitteelta, kun kirjaudut ulos tai poistat tunnuksen.\n\nJotta sivusto aukeaa ja arvio toimii ilman yhteyttä, selaimesi tallennustilassa pidetään kirjautuneena myös kopio tiedoistasi: nimesi ja asetuksesi, paino, pituus ja sukupuoli, mahdollinen oma kalibroitu malli, kolmen viime päivän juomat ja viimeisin juoma, suosikit ja omat drinkit. Kopiota ei ole salattu, joten laitteesi selainta käyttävä voi nähdä sen. Se poistetaan, kun kirjaudut ulos tai poistat tunnuksen tai kun sivusto huomaa istuntosi päättyneen, eikä yli 30 päivää vanhaa kopiota käytetä. Botin sovelluksessa Telegramissa kopiota ei tehdä.\n\nJos otat asetuksista käyttöön juomien määrän asennetun sovelluksen kuvakkeessa, illan juomien määrä näkyy laitteesi aloitusnäytöllä kaikille, jotka sen näkevät; valinta pidetään vain selaimesi tallennustilassa.\n\n<b>Kuvat, kamera ja jakaminen</b>\nAlkon tuotekuvat sekä Telegram-ryhmien kuvat ja Discord-palvelimien kuvakkeet haetaan sivuston palvelimen kautta, joten selaimesi ei ota niitä varten yhteyttä Alkoon, Telegramiin tai Discordiin. Kuvia ei tallenneta levylle.\n\nViivakoodin ja QR-koodin lukija käyttää kameraa tai kuvaa vain selaimessasi: palvelimelle lähetetään pelkkä viivakoodin numero tai QR-koodin kutsu.\n\nKun jaat asennettuun sovellukseen Alkon tai Alkometriikan tuotelinkin, viivakoodin, kuvan viivakoodista tai tekstiä, se luetaan selaimessasi: palvelimelle lähetetään vain tuotenumero, viivakoodin numero tai hakusana, kuten hakiessa itse. Jaettu kuva odottaa lukemista vain laitteellasi ja poistetaan heti luettuna; jos sovellus ei ollut vielä käynnissä ja jako päätyy palvelimelle, kuvaa ei lueta eikä tallenneta. Jaettu kutsulinkki avaa kutsun sivun samoin kuin linkin avaaminen.\n\n<b>Ilmoitukset ja tiedotteet</b>\nAsetuksista voi ottaa käyttöön selaimen ilmoitukset: silloin selaimesi push-palvelun osoite ja salausavaimet tallennetaan salattuina tunnukseesi, jotta sinulle voidaan lähettää varoitus tunnuksen poistamisesta, tieto kirjautumistapojen muutoksista ja Bläkkiskilin tiedotteita. Ilmoitukset kulkevat selaimen push-palvelun kautta, eikä niitä käytetä muuhun; voit poistaa ne käytöstä milloin tahansa.\n\nTiedotteiden lukutila (mitkä tiedotteet olet jo nähnyt) tallennetaan tunnukseesi, jotta kukin tiedote näytetään vain kerran, ja samoin se, lähetetäänkö tiedotteet sinulle viesteinä (Telegramiin, Discordiin tai ilmoituksena) vai näytetäänkö ne vasta, kun käytät bottia tai sivustoa. Jos tiedotetta ei saada perille millään tavalla (esimerkiksi olet estänyt botin), se merkitään, jotta sitä ei yritetä lähettää uudelleen.\n\n<b>Virheilmoitukset</b>\nJos sivu kohtaa ohjelmavirheen, selaimesi lähettää palvelimelle virheen kuvauksen (virheilmoitus, kohta sivuston ohjelmakoodissa ja sivun tyyppi, ei osoitetta, tunnustasi tai kirjoittamiasi tietoja). Samoin lähetetään tieto, jos selaimesi estää sivuston omaa ohjelmakoodia tekemästä jotain sivuston suojausasetusten vuoksi: mitä estettiin ja miltä sivustolta se olisi haettu. Tiedot välitetään ylläpitäjille Telegramissa tai Discordissa vian korjaamiseksi, eikä niitä tallenneta.\n\nAsetuksista lähettämäsi ilmoitus ongelmasta tai kehitysidea tallennetaan tunnukseesi liitettynä ja salattuna, kunnes ylläpitäjä käsittelee sen, enintään 90 päivää. Mukaan tulevat lomakkeella näkyvät tekniset tiedot (sivuston versio, selain, näytön koko, kieli ja se, avasitko sivuston sovelluksena), jos et jätä niitä pois. Ylläpitäjät näkevät viestin ja tekniset tiedot, mutta eivät lähettäjää.\n\n<b>Ylläpito</b>\nYlläpitäjä voi hakea tunnuksesi Telegram- tai Discord-tunnisteellasi ja näkee siitä nimesi, kirjautumistapasi ja rajoituksesi. Hausta ja rajoituksista lähtee viesti kaikille ylläpitäjille: siinä kerrotaan, kuka ylläpitäjä teki ja mitä, mutta ei, kenen tunnusta se koski.\n\n<b>Mitä ryhmissä näkyy</b>\nRyhmän jäsenet näkevät toistensa kuvaajanimet, promillearviot ja juotujen annosten määrät, ja /yhteenveto näyttää ryhmälle nimeltä illan juomat, joita ainakin kaksi jäsentä joi, ja kuinka moni kutakin joi, jos juojia oli vähintään kolme (ei sitä, kuka joi mitäkin). Verkkoryhmän jäsen voi katsoa ryhmän nimet, promillet ja annokset myös botin valikosta (Web → Ryhmät), jolloin ne kulkevat hänelle Telegramin tai Discordin kautta.\n\nRyhmän vuosikatsaus verkkosivulla kertoo jäsenille ryhmän vuoden yhteislukuina ilman nimiä: esimerkiksi juomien ja annosten määrän, illan, jona useimmat joivat, vuoden myöhäisimmän juoman ajan ja juomat, joita vähintään kaksi jäsentä on juonut. Siihen lasketaan nykyisten jäsenten koko vuoden juomat, myös ennen ryhmään liittymistä kirjatut, ja se näytetään vain, jos vähintään kolme jäsentä on kirjannut juomia. Pienessä ryhmässä luvuista voi silti päätellä, kenestä on kyse. Lukuja ei tallenneta, mutta jäsen voi jakaa yhteenvedon kuvana, jossa on ryhmän nimi.\n\nAamulla ryhmän sivu näyttää jäsenille myös edellisen yön kuvaajan sekä samat luvut ja juomat kuin /yhteenveto.\n\nVerkkoryhmän omistaja ja ylläpitäjät voivat kirjoittaa ryhmän sivulle ilmoituksen, joka tallennetaan salattuna ilman tietoa kirjoittajasta. Jäsenet näkevät sen, ja jos kirjoittaja niin valitsee, myös kaikki ryhmän näyttöjen katsojat.{events}\n\n<b>Näyttölinkit</b>\nRyhmästä voi luoda <b>näyttölinkin</b> esimerkiksi tv:tä tai muuta yhteistä näyttöä varten (verkossa luodussa ryhmässä sen voivat luoda omistaja, ylläpitäjät ja kutsujat): linkin haltija näkee ryhmän jäsenten nimet ja promillet ilman kirjautumista, kunnes linkki vanhenee (enintään 7 päivässä) tai se perutaan. Näytölle voi valita myös pikakutsun QR-koodin, jolla kuka tahansa näytön näkevä voi liittyä ryhmään. Linkin voi perua sen luoja, verkossa luodun ryhmän omistaja tai ylläpitäjä tai Telegram-ryhmän ylläpitäjä.\n\nLinkin luoja ja verkossa luodun ryhmän omistaja ja ylläpitäjät voivat ohjata avointa näyttöä ryhmän sivulta. Valinnat (kieli, teema, väri, tekstin koko, tilanne, nimien piilotus ja äänet) ja niiden ajat tallennetaan linkin tietoihin ilman tietoa valitsijasta, ja ne poistuvat linkin mukana.\n\nJokainen voi valita näkyvänsä näytöillä nimettömänä tai jättäytyä niiltä kokonaan pois (ryhmän sivulla tai botin yksityisviestissä komennolla /nimeton).\n\n<b>Pikakutsut</b>\nVerkkoryhmän omistaja, ylläpitäjät ja kutsujat voivat luoda <b>pikakutsun</b> (muut jäsenet eivät näe sen linkkiä): liittymislinkin, jonka haltija näkee ryhmän nimen, jäsenmäärän ja kutsun luojan nimen (ei, jos tämä näkyy näytöillä nimettömänä tai ei lainkaan), ja pääsee tunnuksellaan liittymään ryhmään, kunnes kutsu päättyy tai sen peruu luoja tai ryhmän omistaja tai ylläpitäjä. Luoja valitsee, milloin kutsu päättyy (enintään vuoden päästä) vai onko se voimassa, kunnes se perutaan; se päättyy myös, kun luoja poistuu ryhmästä tai poistaa tunnuksensa, ellei ryhmän omistaja tai ylläpitäjä ole ottanut sitä nimiinsä.\n\nKutsusta tallennetaan, kuinka monta sillä on liittynyt, mutta ei sitä, ketkä. Kutsulle annetun nimen näkevät vain ne, jotka voivat luoda kutsuja, ja se tallennetaan salattuna.\n\nSamat tiedot näkyvät linkin esikatselussa, jonka esimerkiksi WhatsApp, Telegram tai Discord hakee, kun linkki jaetaan (Telegram ja Discord hakevat sen omilta palvelimiltaan). Kun jaat pikakutsun Telegramiin botin sovelluksessa (Mini App), botti valmistelee Telegramille kutsuviestin (ryhmän nimi, linkki ja voimassaoloaika), jonka Telegram lähettää valitsemaasi keskusteluun.\n\nPikakutsu päättyy ja sen luojan näyttölinkit perutaan myös, jos häneltä otetaan kutsujan oikeus.\n\n<b>Telegram-ryhmät ja Discord-palvelimet</b>\nRyhmän sivu ja näyttölinkki näyttävät Telegram-ryhmän kuvan tai Discord-palvelimen kuvakkeen. Telegram-ryhmän kuvaa varten ja siksi, että ylläpitäjät tunnistetaan kysymällä ne Telegramilta, ryhmän Telegram-tunniste tallennetaan salattuna, kun ryhmässä käytetään bottia.\n\nSen avulla botti myös kertoo ryhmälle kerran vuodessa, että ryhmän vuosikatsaus on valmis. Viestissä ei ole ryhmän lukuja, ja kuka tahansa ryhmässä voi kytkeä viestit pois sen alla olevasta painikkeesta.\n\nTelegram-ryhmään tai Discord-palvelimelle, jonka ryhmä jo on olemassa, voi liittyä myös ryhmän sivulta (esimerkiksi näytön QR-koodista) ilman /moro-komentoa: silloin Telegramilta tai Discordilta kysytään, onko kyseinen kirjautumisesi ryhmässä tai palvelimella, ja vain sen jälkeen sinut lisätään. Kysymykseen liitetään vain ryhmän tai palvelimen tunniste ja oman kirjautumisesi tunniste, ja vastauksesta tallennetaan vain nimesi kyseisellä alustalla salattuina, kun liityt ryhmään.\n\n<b>Ryhmien roolit ja hallinta</b>\nVerkossa luodun ryhmän omistaja voi nimetä jäseniä ylläpitäjiksi ja kutsujiksi, ja ylläpitäjät voivat nimetä kutsujia. Rooli tallennetaan jäsenyyteen, se poistuu jäsenyyden mukana, ja ryhmän jäsenet näkevät toistensa roolit.\n\nJos järjestät ryhmäluettelosi itse, järjestyskin tallennetaan jäsenyyksiisi, ja vain sinä näet sen.\n\nOmistaja voi poistaa ryhmästä kenet tahansa, ylläpitäjä muut kuin omistajan ja ylläpitäjät.\n\nVerkossa luodun ryhmän nimi tallennetaan salattuna.\n\nBläkkiskilin ylläpitäjä voi nostaa verkkoryhmän jäsenrajaa esimerkiksi isoa tapahtumaa varten. Hän hakee ryhmän sen sivun tai pikakutsun linkillä ja näkee silloin ylläpitosivulla ryhmän nimen, jäsenmäärän ja jäsenrajan, mutta ei jäseniä. Ryhmät, joiden rajaa on nostettu, näkyvät sivulla samoin tiedoin kaikille Bläkkiskilin ylläpitäjille.",

  // Added after the website part when casting is on (CAST_APP_ID; web/src/routes/cast).
  privacy_cast:
    "\n\n<b>Näytölle lähettäminen (Google Cast)</b>\nKun avaat sivun, jolta näyttölinkki lähetetään tv:hen tai muulle näytölle, tai käynnissä olevan lähetyksen asetukset, selaimesi lataa Googlen Cast-ohjelmiston Googlen palvelimilta, ja samoin tekee näyttö. Google näkee silloin esimerkiksi IP-osoitteesi ja laitteen tiedot ja käsittelee niitä omien ehtojensa mukaan.\n\nNäyttölinkin avain ja näytölle valitsemasi asetukset (kieli, teema, väri, tekstin koko, QR-koodi, nimien piilotus, äänet ja OLED-suojaus) välitetään näytölle Cast-yhteyden kautta, ja näyttö kertoo samaa kautta asetuksensa sekä näyttämänsä ryhmän ja näyttölinkin tunnisteet.\n\nRyhmän sivulta aloitettua lähetystä varten tehty näyttölinkki perutaan, kun lähetys päättyy, viimeistään noin 15 minuuttia sen jälkeen. Muilla sivuston sivuilla Googlen ohjelmistoa ei ladata.",

  // The end of the website's privacy text for the accounts in the Spotify test only (SPOTIFY_TESTERS,
  // src/server/api/docs.ts; web/src/routes/screen/music).
  privacy_spotify_test:
    "<b>Spotify-testi</b>\nOlet mukana kokeilussa, jossa ryhmän näytöllä voi soittaa musiikkia Spotifysta. Tämä kohta näkyy vain kokeilijoille. Palvelimen asetuksissa on tätä varten Telegram- tai Discord-tunnuksesi numero, kunnes kokeilu tai osallistumisesi päättyy.\n\nKun yhdistät Spotifyn, kirjaudut Spotifyn sivulla, ja selaimesi lataa soittimen ja kansikuvat Spotifyn palvelimilta. Spotify näkee silloin esimerkiksi IP-osoitteesi, laitteen tiedot ja kuuntelemasi musiikin ja käsittelee niitä omien ehtojensa mukaan. Ryhmän nimiä, juomia tai promilleja ei lähetetä Spotifylle.\n\nSpotifyn antamat avaimet säilyvät vain selaimesi avoimessa välilehdessä, kunnes suljet sen tai katkaiset yhteyden, eikä niitä lähetetä Bläkkiskilin palvelimelle. Sama koskee näytölle liittämääsi Jam-kutsua. Soittolistasi haetaan selaimeesi, kun avaat musiikin valinnan, ja niiden nimet näkyvät silloin näytöllä. Niitä ei lähetetä Bläkkiskilin palvelimelle. Kun haet kappaleita, selaimesi lähettää hakusanasi suoraan Spotifylle, ja jonoa ja soittamista varten annat luvan nähdä Spotify-tilisi toiston ja jonon ja ohjata niitä. Jonon kappaleet näkyvät näytöllä, kun avaat sen. Näytöllä näkyy ja siltä voi ohjata myös musiikkia, joka soi muilla Spotify-laitteillasi, ja laitteidesi nimet näkyvät, kun musiikki soi niillä tai avaat laitelistan. Spotifyn yksityistä istuntoa ei näytetä. Soitin vaatii luvan myös Spotify-tilisi sähköpostiosoitteeseen ja tilaustietoihin, mutta Bläkkiskili ei hae niitä. Luvan voit perua Spotify-tilisi asetuksista.",

  // The privacy text's paragraph on Calibrate (breathalyzer measurements: /mittaus and the website's
  // Kalibrointi page) and the research opt-in. Before the website paragraph. Keep it in step with
  // services/calibration.ts and services/research.ts.
  privacy_calibration:
    "\n\n<b>Alkometrimittaukset</b>\nVoit tallentaa alkometrin lukemia (/mittaus tai verkkosivun Kalibrointi) verrataksesi niitä arvioihin. Mittauksesta tallennetaan aika sekä salattuina lukema ja yksikkö, alkometrin valmistaja ja malli (jos kerrot), muistiinpanot ja paino, pituus ja sukupuoli lisäyshetkellä.\n\nMittaukset näkyvät vain sinulle, eivät ryhmille, näyttölinkeillä tai ylläpidolle. Palvelimen ylläpitäjä pystyy teknisesti lukemaan ne kuten muutkin tietosi, koska hänellä on pääsy tietokantaan ja salausavaimeen.\n\nJos otat käyttöön oman kalibroidun mallin, tunnukseesi tallennetaan valintasi sekä mittauksista lasketut luvut (salattuina) ja niiden käyttöönottoajat (jotta aiemmat arviot eivät muutu), kunnes poistat tunnuksesi. Promillesi lasketaan silloin mallilla kaikkialla, myös ryhmissä ja näyttölinkeillä. Tutkimukseen ilmoittautuminen (verkkosivulla) on vapaaehtoista, ei oletuksena päällä, ja sen voi perua milloin tahansa. Siitä tallennetaan vain hyväksytyn tekstin versio ja ajankohta. Tällä hetkellä tutkimusaineistoa ei kerätä, eikä tietojasi siirretä tai luovuteta mihinkään.",

  // The research opt-in on the Calibrate page, paragraph by paragraph (plain text). It is what a
  // person agrees to: change it only together with RESEARCH_CONSENT_VERSION (services/research.ts).
  research_consent: [
    "Tutkimukseen ilmoittautuminen on vapaaehtoista ja erillään omista mittauksistasi. Se ei ole oletuksena päällä, eikä se vaikuta siihen, miten voit käyttää Bläkkiskiliä.",
    "Tällä hetkellä tutkimusaineistoa ei kerätä. Ilmoittautumisesta tallennetaan vain tieto siitä, että ilmoittauduit, tämän tekstin versio ja ajankohta. Mittauksiasi tai muita tietojasi ei siirretä tai luovuteta mihinkään.",
    "Jos aineiston keräys aloitetaan, siihen on tarkoitus ottaa vain mittausten vertailuun tarvittavat tiedot ilman nimeä tai tunnisteita: lukema ja yksikkö, alkometrin malli, juomien alkoholimäärät ja ajat suhteessa mittaukseen (ei päivämääriä), pyöristetty paino ja pituus, sukupuoli sekä arviot ja niiden laskentatavat. Aineistolla arvioitaisiin ja kehitettäisiin promillearvioiden laskentaa, ja tuloksia julkaistaisiin vain yhteenvetoina.",
    "Ennen kuin mitään kerätään, keräyksen tarkat ehdot (esimerkiksi kuka aineistoa käsittelee, missä ja kuinka kauan sitä säilytetään) kerrotaan tämän tekstin uudessa versiossa, ja sinulta kysytään uudelleen. Tämä ilmoittautuminen ei yksin salli minkään tietojen keräämistä. Aiemmin tallennettuja mittauksia ei siirretä aineistoon ilman erillistä suostumusta.",
    "Voit perua ilmoittautumisen milloin tahansa tältä sivulta, jolloin tieto siitä poistetaan. Omat mittauksesi pysyvät tunnuksessasi, kunnes poistat ne.",
  ],

  /** {where} of the terms: the website's copy, when the website is on. */
  terms_where: " ja verkkosivulla {url}",
  terms:
    "<b>Käyttöehdot</b>\n\nNämä ehdot koskevat Bläkkiskilin botteja ja verkkosivua. Käyttämällä Bläkkiskiliä olet hyväksynyt ne. Bläkkiskilin päätarkoitus on arvioida alkoholin määrää kehossa. Bläkkiskilin toiminta voi muuttua tai pysähtyä milloin vain. Sinun täytyy olla yli 18 vuotta käyttääksesi Bläkkiskiliä. Bläkkiskilin kehittäjät tai ylläpitäjät eivät ole vastuussa mistään suorasta tai epäsuorasta haitasta, jota palvelun käyttäminen voi aiheuttaa. Bläkkiskili on ilmainen käyttää.\n\nOminaisuuksien, kuten promillejen arvioimisen, takia Bläkkiskili tallentaa käyttäjistä tietoja ja käyttää niitä laskennassa. Sinuun suoraan linkitettävät tiedot tiivistetään tai salataan ennen tallentamista. Tietoja ei myydä, eikä niitä luovuteta kenellekään omiin tarkoituksiinsa. Palvelun tuottamiseen tarvittavat palveluntarjoajat käsittelevät niitä vain sitä varten: palvelin- ja varmuuskopiopalvelut, verkkosivun liikenteen välittävä Cloudflare sekä Telegram ja Discord, joiden kautta botin viestit kulkevat. Lisäksi tietojasi näkevät ne, joille itse näytät niitä: ryhmiesi jäsenet sekä näyttölinkkien ja Discord-aktiviteetin katsojat. Tarkemmin asiasta kerrotaan yksityisyystiedoissa. Voit ladata tietosi komennolla /tiedot tai Asetukset → Lataa kaikki tiedot ja poistaa ne milloin tahansa asetuksista.{retention}\n\n<b>Jaettu sisältö</b>\nViivakoodeille lisäämäsi tuotteet näkyvät kaikille käyttäjille, ja ne jäävät muiden käyttöön, vaikka poistaisit tunnuksesi. Älä kirjoita tuotteisiin, ryhmien nimiin tai muuhun muille näkyvään tekstiin loukkaavaa sisältöä tai toisten henkilötietoja; ylläpitäjät voivat poistaa tällaisen sisällön. Näyttölinkin tai pikakutsun luoja vastaa siitä, kenelle linkin jakaa: näyttölinkin haltija näkee ryhmän jäsenten nimet ja promillet, ja pikakutsun haltija voi liittyä ryhmään. Peru linkki, jos se päätyy vääriin käsiin.\n\nBläkkiskilin tuottamat arviot ovat arvioita, eikä niihin voi missään tapauksessa täysin luottaa. Arviot tai niiden vertailu alkometrin lukemiin eivät kerro, oletko ajokunnossa tai onko ajaminen turvallista tai laillista. Noudata lakia, kun käytät alkoholia.\n\nNämä käyttöehdot voivat muuttua milloin vain ilman erillistä huomautusta. Uusimmat käyttöehdot voi aina lukea botin /terms-komennolla{where}.",

  retention:
    " Tunnus ja kaikki sen tiedot poistetaan automaattisesti, jos Bläkkiskiliä ei ole käytetty {months} kuukauteen. Saat tästä varoituksen privaviestinä tai selaimen ilmoituksena {warn_days} päivää etukäteen.",

  inactivity_warning:
    E.goat + " <b>Bäää!</b> Et ole käyttänyt Bläkkiskiliä {months} kuukauteen, joten tunnuksesi ja kaikki tietosi poistetaan {warn_days} päivän kuluttua.\n\nJos haluat pitää tunnuksesi, käytä bottia, esimerkiksi komennolla /start. Voit ladata kaikki tallennetut tietosi komennolla /tiedot.",

  // The same warning as a Web Push notification (plain text, not Telegram HTML), for web accounts.
  inactivity_push_title: "Bläkkiskili",
  inactivity_push_body:
    "Et ole käyttänyt Bläkkiskiliä {months} kuukauteen. Tunnuksesi ja kaikki tietosi poistetaan {warn_days} päivän kuluttua. Jos haluat pitää tunnuksesi, avaa Bläkkiskili.",
  // The notification's buttons (Chromium): open the site, or its data download in Asetukset.
  inactivity_push_keep: "Pidä tunnus",
  inactivity_push_data: "Lataa tiedot",

  group_year: {
    text: "🎉 <b>Ryhmän vuosi {year} on valmis</b>\n\nKili laski ryhmän vuoden yhteen: yhteisin ilta, yhteisin juoma ja se, millainen porukka olette. Nimiä ei mainita.\n\nKatsaus näkyy vain ryhmän jäsenille (liity komennolla /moro), ja se löytyy ryhmän sivulta 14.1. asti.",
    open: "🎉 Avaa ryhmän vuosi",
    off: "🔕 Ei enää näitä viestejä",
    on: "🔔 Viestit pois päältä, laita päälle",
  },
  // To every admin, when one of them uses their rights (src/bot/adminnotice.ts): never whose account it was.
  // To the admins: someone sent feedback from the website's settings (feedbackNotice in src/bot/admin.ts).
  feedback_admin: {
    problem: "🐞 <b>Uusi ilmoitus ongelmasta</b>\n\nLue ja kuittaa se ylläpitosivulla:\n{link}",
    idea: "💡 <b>Uusi kehitysidea</b>\n\nLue ja kuittaa se ylläpitosivulla:\n{link}",
  },

  admin_notice: {
    message: "🛡 <b>Ylläpitäjä {name}</b>\n\n{actions}\n\nJos tätä ei tehnyt kukaan teistä, ylläpitäjän tunnus on väärissä käsissä: toimi heti (RUNBOOK, kohta 6).",
    find: "haki käyttäjän tunnuksen ylläpitosivulla",
    find_none: "haki käyttäjää ylläpitosivulla, mutta tunnusta ei ollut",
    restrict: "rajoitti käyttäjän tunnusta: {scope}, {until}",
    lift: "poisti käyttäjän tunnuksen rajoituksen: {scope}",
    scopes: { all: "koko palvelu", products: "tuotteet", reports: "virheilmoitukset" },
    verify: "vahvisti tuotteiden lisääjän",
    unverify: "perui tuotteiden lisääjän vahvistuksen",
    find_group: "haki ryhmän linkillä ylläpitosivulla",
    find_group_none: "haki ryhmää ylläpitosivulla, mutta sitä ei ollut",
    group_limit: "muutti verkkoryhmän jäsenrajaksi {limit}",
    product_edit: "muokkasi käyttäjän lisäämää tuotetta <b>{name}</b> (<code>{ean}</code>)",
    product_delete: "poisti käyttäjän lisäämän tuotteen <b>{name}</b> (<code>{ean}</code>)",
    reports_cleared: "kuittasi tuotteen <b>{name}</b> (<code>{ean}</code>) virheilmoitukset",
    feedback_cleared: "kuittasi palautteen",
    more: "ja {count} muuta",
  },

  // A way to sign in was added or removed (src/bot/loginnotice.ts), wherever it was done.
  login_change: {
    added: "🔐 Tunnukseesi lisättiin kirjautumistapa: <b>{login}</b>.{help}",
    removed: "🔐 Tunnuksestasi poistettiin kirjautumistapa: <b>{login}</b>.{help}",
    help: "\n\nJos teit tämän itse, sinun ei tarvitse tehdä mitään. Jos et, joku muu voi käyttää tunnustasi: avaa sivuston asetukset, poista kirjautumistavat, joita et tunne, ja kirjaudu ulos kaikkialta.",
    push_title: "🔐 Kirjautumistapa muuttui",
    push_body: {
      added: "Tunnukseesi lisättiin kirjautumistapa: {login}. Jos et tehnyt tätä itse, avaa asetukset.",
      removed: "Tunnuksestasi poistettiin kirjautumistapa: {login}. Jos et tehnyt tätä itse, avaa asetukset.",
    },
  },

  // A personal API token was made in Settings (src/bot/loginnotice.ts).
  api_token_created: {
    message: "🔑 Tunnukseesi luotiin API-avain: <b>{name}</b>.\n\n{can} Jos teit tämän itse, sinun ei tarvitse tehdä mitään. Jos et, joku muu voi käyttää tunnustasi: avaa sivuston asetukset, poista avain ja kirjautumistavat, joita et tunne, ja kirjaudu ulos kaikkialta.",
    can_read: "Avaimella voi lukea promillearviosi, juomasi ja suosikkisi kirjautumatta.",
    can_read_estimate: "Avaimella voi lukea promillearviosi kirjautumatta, mutta ei juomiasi.",
    can_log: "Sillä voi myös kirjata juomia ja perua kirjaamansa.",
    can_edit_favorites: "Sillä voi myös lisätä ja poistaa suosikkeja.",
    can_add_products: "Sillä voi myös lisätä uusia tuotteita kaikkien käyttöön.",
    push_title: "🔑 Uusi API-avain",
    push_body: "Tunnukseesi luotiin API-avain: {name}. Jos et tehnyt tätä itse, avaa asetukset.",
  },

  // One in use expires within a week (src/bot/tokenexpiry.ts).
  api_token_expiring: {
    message: "🔑 API-avaimesi <b>{name}</b> vanhenee {date}. Sen jälkeen sitä käyttävä ohjelma lakkaa toimimasta.\n\nJos tarvitset avainta vielä, luo sivuston asetuksissa uusi ja vaihda se ohjelmaan.",
    push_title: "🔑 API-avain vanhenee",
    push_body: "API-avaimesi {name} vanhenee {date}. Jos tarvitset sitä vielä, luo asetuksissa uusi.",
  },

  announcement: "📣 <b>Tiedote {date}</b>\n{text}",

  // A "push: true" announcement as a Web Push notification (the body is the announcement text).
  announcement_push_title: "📣 Tiedote",

  about:
    "<b>Bläkkiskili</b> arvioi veren alkoholipitoisuutta juomiesi perusteella. Se perustuu Joonas Ulmasen (@ultsi) alkuperäiseen Bläkkisvuoheen (https://gitlab.com/ultsi-projects/blakkisvuohi), mutta ei ole alkuperäisen tekijän ylläpitämä. Bläkkiskili on vapaata ohjelmistoa GPLv3-lisenssillä tai sen uudemmalla versiolla.\n\nAlkon tuotetiedot tulevat <a href=\"https://alkometriikka.fi\">Alkometriikasta</a>.{source}{version}{maintainer}\n\nKäyttöehdot: /terms",

  commands: {
    moro: "Rippaa rauhassa kera {chat_title} -kavereiden.",
    // /moro without an account (moro.ts): a button to registration, then the bot joins them.
    moro_register: "Rekisteröidy ensiksi alla olevalla napilla. Kun tunnus on valmis, lisään sinut ryhmään {chat_title}.",
    moro_joined: "Lisäsin sinut ryhmään {chat_title}.",
    moro_retry: "En saanut lisättyä sinua ryhmään {chat_title}: kirjoita siellä /moro uudestaan.",
    poistu: "Ei enää rippausta kera {chat_title} -kavereiden.",
    promillet_group: "<b>{chat_title}</b> -käyttäjien rippitaso:\nKäyttäjä...‰ (annoksia 12h/24h)\n\n{list}",
    promillet_item: "{name}... {permilles} ({std12h}/{std24h})",
    annokset_group: "<b>{chat_title}</b> -käyttäjien rippitaso:\nKäyttäjä...annoksia (yht. 12h/24h)\n\n{list}",
    annokset_item: "{name}... {standard_drinks}kpl ({std12h}/{std24h})",
    nobody: "Kukaan ei ole juonut. Vielä.",
    /** /komennot: the heading of the list. */
    list_title: "<b>Komennot</b>",
    kuvaaja_title: "Promillekuvaaja feat. {name}",
    kuvaaja_empty: "Ei piirrettävää: kukaan ei ole juonut viime aikoina. Vielä.",
    // /yhteenveto (src/lib/recap.ts): a night runs from noon to noon. {Weekday} is capitalised.
    yhteenveto: {
      title: "<b>{Weekday}-illan yhteenveto</b>\n{chat_title} · {date} klo 12 alkaen",
      totals: "🍻 {drinks}, {standard_drinks} annosta, {people}",
      busiest: "⏰ Vilkkain tunti: klo {hours}, {drinks}",
      top: "🏆 Näitä joi useimpi:",
      top_item: "• {name}: {people}",
      drink_one: "{n} juoma",
      drink_many: "{n} juomaa",
      person_one: "{n} juoja",
      person_many: "{n} juojaa",
      empty: "{Weekday}-iltana ({date}) ryhmässä {chat_title} ei kellotettu juomia.",
    },
    adopted: "Toin {count} vanhan Bläkkisvuohen jäsentä tämän ryhmän listauksiin.",
    stats_private:
      "Olet {day_count} päivän aikana tuhonnut {grams} grammaa alkoholia, joka vastaa {standard_drinks} annosta. Keskimäärin olet juonut {avg} annosta per päivä.",
    // /stats and /stats2 in a group: {global} and {unit} of stats_group.
    stats_global_count: "{n} juomaa",
    stats_global_grams: "{n} annosta",
    stats_unit_count: "juomina",
    stats_unit_grams: "annoksina",
    stats_group:
      "Tilastoja:\n\nRyhmän jäsenet ovat {day_count} päivän aikana tuhonneet {grams} grammaa alkoholia, joka vastaa {standard_drinks} annosta. Keskimäärin on juotu {avg} annosta per päivä. Lisäksi kaikki käyttäjät globaalisti ovat yhteensä tilastoineet {global}. Hienosti.\n\nTop10 tilastot <b>{unit}</b>:\n\n{list}",
    laatta_confirm: "Olet laattaamassa viimeksi juodun juomasi ({name}, {created}). Oletko varma?",
    laatta_cancel: "Laatta peruttu.",
    whoami:
      "Käyttäjä {name}\nPaino: {weight}kg\nPituus: {height}cm\nSukupuoli: {gender}\nKäyttäjä luotu: {created}",
    data_reply: "Tässä kaikki sinun käyttäjätunnukseesi liitetyt tiedot. Voit tuoda ne takaisin komennolla /tuo.",
    gdpr_reply: "Tässä kaikki tallennetut tietosi. Pura paketti ja avaa index.html. Tiedostot on tarkoitettu tietojen katseluun, ei vanhan /data-viennin tavoin uudelleen tuomiseen.",
    data_too_many: "Olet ladannut tietosi jo {max} kertaa tunnin sisällä. Kokeile myöhemmin uudelleen.",
    data_link: "Tietosi ladataan verkkosivulta, jotta tiedosto ei jää tähän keskusteluun: {link}\n\n{where}\n\nLinkki toimii kerran ja vanhenee {minutes} minuutissa. Älä jaa sitä muille: sillä pääsee tunnukseesi.",
    data_link_all: "Paina sivulla <b>Täydellinen tietovienti</b> -kohdan <b>Lataa</b>.",
    data_link_csv: "Avaa sivulla <b>Vanhan Bläkkisvuohen CSV-tiedostot</b> ja paina <b>Lataa tietoni</b>. Voit tuoda paketin takaisin komennolla /tuo.",
    data_link_app: "📥 Lataa Telegramissa",
    data_none: "Sinun käyttäjätunnuksella ei ole tallennettu yhtään tietoa.",
    yhdista: {
      usage:
        "Tällä komennolla yhdistät tämän Telegram-tilin tunnukseen, jonka olet luonut toisessa palvelussa. Luo siellä yhdistämiskoodi asetuksista ja lähetä tänne <code>/yhdista KOODI</code>.",
      done: "Yhdistetty! Voit nyt käyttää tunnustasi {name} myös täältä.",
      invalid: "Koodi on väärä tai vanhentunut. Luo uusi koodi ja yritä uudelleen.",
      already_linked: "Tämä Telegram-tili on jo yhdistetty tähän tunnukseen.",
      has_account:
        "Tällä Telegram-tilillä on jo oma tunnus, eikä tunnuksia voi yhdistää. Jos haluat käyttää toista tunnusta, lataa tietosi talteen komennolla /data ja poista tämän tilin tunnus asetuksista.",
      platform_taken: "Tunnukseen on jo yhdistetty toinen Telegram-tili. Irrota se ensin tunnuksen asetuksista.",
    },
    web: "Tästä linkistä pääset kirjautumaan verkkosivulle: {link}\n\nLinkki toimii kerran ja vanhenee {minutes} minuutissa. Älä jaa sitä muille: sillä pääsee tunnukseesi.",
    web_group: {
      text: "Ryhmän {chat_title} sivu verkossa: {link}\n\nSivu näkyy vain ryhmän jäsenille.{join} Jos et ole vielä kirjautunut verkkosivulle, lähetä minulle privaviestinä /web, niin saat kirjautumislinkin. Avaa sen jälkeen tämä linkki uudelleen.",
      join: " Liity ensin ryhmään komennolla /moro.",
      // The link opens the Mini App, signed in (or creating an account there); the browser's way stays.
      text_app:
        "Ryhmän {chat_title} sivu: {link}\n\nSivu aukeaa Telegramissa, ja se näkyy vain ryhmän jäsenille.{join} Selaimessa sivu on {web_link}: kirjaudu ensin lähettämällä minulle privaviestinä /web.",
    },
    admin_stats:
      "Tilastoja:\nKäyttäjiä on yhteensä {users}kpl, joista 14pv sisällä aktiivisia {active14}, ja 7pv sisällä aktiivisia {active7}.\nRyhmiä on yhteensä {groups}kpl, joista 14pv sisällä aktiivisia {groups14}, ja 7pv sisällä aktiivisia {groups7}. Lisäksi kaikki käyttäjät ovat yhteensä tilastoineet {drinks} juomaa.\nTop10 tilastot:\n\n{list}",
    help:
      "Bläkkiskili auttaa sinua ja ystäviäsi seuraamaan rippauksesi (lue: promillejesi) tasoa. Aloita lähettämällä minulle privaviestinä /start.\n\nLuo ensimmäiseksi tunnus. Sen jälkeen voit alkaa kellottamaan juomia sisään /start-valikosta. Minut voi myös lisätä ryhmään, jolloin kerron /promillet-komennolla kaikkien ryhmässä olevien rippitasot. Jokaisen ryhmäläisen täytyy kuitenkin sanoa ryhmässä /moro, jotta he pääsevät rippilistaukseen mukaan.{web}\n\nKaikki komennot: /komennot",
    // /mittaus: breathalyzer readings (Calibrate), private chat only.
    mittaus: {
      usage: "Lisää lukema: <code>/mittaus 0,45</code> (‰), <code>0,045 %</code> tai <code>0,21 mg/l</code>. Aiempi aika: <code>/mittaus 0,45 klo 23.10</code>.",
      web: " Muokkaus ja kuvaajat: Kalibrointi-sivu (/web).",
      disclaimer: "Kumpikaan luku ei kerro, oletko ajokunnossa. Älä juo enempää mittausten takia.",
      saved: "Tallennettu: <b>{reading}</b>{converted} klo {time}.",
      converted: " (≈ {permilles}‰)",
      compared: "Arvio silloin: <b>{estimate}‰</b>, ero (arvio − mittaus) {difference}‰{relative}.",
      relative: " ({percent} %)",
      absorption: "Arvio oli vielä nousussa.",
      elimination: "Arvio oli laskussa.",
      no_drinks: "Ei vertailua: edeltävältä 3 vuorokaudelta ei ole juomia.",
      invalid: "En ymmärtänyt lukemaa.",
      invalid_value: "Lukema ei kelpaa: enintään 5‰, 0,5 % tai 2,5 mg/l.",
      invalid_time: "Mittausaika ei voi olla tulevaisuudessa.",
      full: "Mittauksia on jo enimmäismäärä. Poista vanhoja Kalibrointi-sivulla.",
      summary_title: "<b>Alkometrimittaukset</b>",
      none: "Ei vielä mittauksia.",
      counts: "Mittauksia {count}, vertailukelpoisia {comparable}.",
      stats: "Arvio − mittaus: keskivirhe {mean}‰, itseisvirhe keskimäärin {mae}‰ ({n} mittausta).",
      too_few: "Tilastot näytetään {min} vertailukelpoisesta mittauksesta alkaen.",
      latest: "<b>Viimeisimmät</b>",
      line: "{date} mittaus {measured}‰, arvio {estimate}‰ ({difference})",
      line_no_drinks: "{date} mittaus {measured}‰, ei vertailua",
      // The personal model: /mittaus oma, /mittaus oletus, and its line in the summary.
      model_active: "<b>Oma malli käytössä</b> {since} alkaen: alkoholi ×{dose}, palaminen {rate}‰/h. Oletusmalliin: /mittaus oletus",
      model_ready:
        "<b>Oma malli valmis:</b> alkoholi ×{dose}, palaminen {rate}‰/h (oletus {default_rate}). Itseisvirhe: oletus {cv_default}‰, oma {cv_calibrated}‰. Käyttöön: /mittaus oma",
      model_no_better: "<b>Oma malli</b> ei ole vielä oletusta parempi (itseisvirhe: oletus {cv_default}‰, oma {cv_calibrated}‰). Lisää mittauksia eri juomakerroilta.",
      model_waiting:
        "<b>Oma malli:</b> sopivia mittauksia {samples}/{min_samples}, juomakertoja {sessions}/{min_sessions}. Sopiva mittaus tehdään, kun promillet ovat jo laskussa, vähintään {min_minutes} min viimeisestä juomasta.",
      model_waiting_chosen: " Otetaan käyttöön, kun se on valmis.",
      model_try: " Kokeile silti: /mittaus kokeile",
      model_trial_active:
        "<b>Oma malli kokeilussa</b> {since} alkaen: alkoholi ×{dose}, palaminen {rate}‰/h. Sitä ei ole vielä varmistettu. Oletusmalliin: /mittaus oletus",
      model_on_trial:
        "Oma malli on kokeilussa tästä eteenpäin (alkoholi ×{dose}, palaminen {rate}‰/h), myös ryhmissä. Sitä ei ole vielä varmistettu, ja luvut muuttuvat mittausten myötä. Aiemmat arviot eivät muutu. Oletusmalliin: /mittaus oletus",
      // When the fit is at a limit of its range (PersonalModelView.bound); keep in step with the website's Kalibrointi page.
      model_bound_low_dose:
        " <b>Mittaukset ovat arvioita selvästi pienempiä</b>, eikä malli pysty korjaamaan eroa kokonaan. Malli toistaa alkometrin virheet, joten tarkista juomat, yksikkö ja alkometri. Jos olet epävarma, pysy oletusmallissa.",
      model_bound_high_dose:
        " <b>Mittaukset ovat arvioita selvästi suurempia</b>, eikä malli pysty korjaamaan eroa kokonaan. Tarkista, että kaikki juomat on merkitty.",
      model_bound_burn:
        " <b>Palaminen poikkeaa arviosta paljon</b>, eikä malli pysty korjaamaan eroa kokonaan. Lisää mittauksia eri illoilta.",
      model_on:
        "Oma malli on käytössä tästä eteenpäin (alkoholi ×{dose}, palaminen {rate}‰/h), myös ryhmissä. Aiemmat arviot eivät muutu. Malli toistaa alkometrisi virheet. Oletusmalliin: /mittaus oletus",
      model_off: "Oletusmalli ({algorithm} v{version}) on käytössä tästä eteenpäin. Aiemmat arviot eivät muutu.",
      model_note: "\nOma malli: alkoholi ×{dose}, palaminen {rate}‰/h.",
    },
    help_web: "\n\nVerkkosivun näyttölinkillä ryhmän promillet saa myös esimerkiksi tv:hen. Jos et halua nimeäsi tai itseäsi näytölle, lähetä minulle privaviestinä /nimeton.",
  },
} as const;

/** The type of the bots' texts in any language. */
export type Strings = Widen<typeof FI>;

/** The bots' texts in the language of the update being handled (Finnish outside one). */
export const S: Strings = localized({ fi: FI, en: EN, sv: SV });

/**
 * The Discord bot's own texts (src/discord/): only what differs from Telegram, e.g. where a text
 * says "privaviestinä" or names a Telegram feature. Everything else uses S, converted from
 * Telegram HTML to Discord markdown. Same markup as S (Telegram HTML).
 */
const D_FI = {
  /** What asDiscord (src/discord/commands.ts) turns into the Discord account in shared texts. */
  telegram_account: "Telegram-tili",
  discord_account: "Discord-tili",
  user404: "Luo ensin tunnus komennolla /tunnus (tai valikosta /start → Luo tunnus).",
  terms_required: "Hyväksy ensin käyttöehdot: luo tunnus uudelleen komennolla /tunnus.",
  guild_only: "Käytä tätä komentoa palvelimella.",
  rate_limited: "Hidasta vähän: liikaa komentoja lyhyessä ajassa.",
  retry: "Yritä uudelleen",
  /** A server as a group (src/discord/groups.ts). */
  groups: {
    /** A server's group whose name the bot couldn't read. */
    server: "Palvelin",
    moro_already: "Olet jo ryhmän {chat_title} listauksissa.",
    poistu_not_member: "Et ole ryhmän {chat_title} listauksissa.",
  },
  import: {
    no_telegram:
      "Vanhan Bläkkisvuohen tiedostot on sidottu Telegram-tiliin. Yhdistä ensin Telegram-tilisi tunnukseesi (Asetukset → Yhdistetyt palvelut ja /yhdista), tai tuo tiedostot Telegramissa.",
    intro:
      "Tuo vanhan Bläkkisvuohen tiedostot komennolla <code>/tuo tiedosto:</code> joko zip-pakettina tai yksi tiedosto kerrallaan: ensin <b>user.csv</b>, sitten <b>drinks.csv</b> ja halutessasi <b>groups.csv</b>. Ne käyvät vain samalle Telegram-tilille, jolla ne ladattiin, joten tunnukseesi pitää olla yhdistetty se Telegram-tili.",
  },
  data_no_telegram:
    "Vanhan Bläkkisvuohen muotoiset CSV-tiedostot tarvitsevat Telegram-tilin, eikä tunnukseesi ole yhdistetty sellaista. Kaikki tietosi saat komennolla /tiedot.",
  barcode: {
    usage: "Anna viivakoodin numero (<code>/viivakoodi numero:</code>) tai kuva viivakoodista (<code>/viivakoodi kuva:</code>).",
    not_image: "Liite ei ole kuva.",
  },
  /** The Activity's button on a server's listings (src/discord/commands.ts activityRow). */
  activity: {
    open: "🐐 Avaa näyttö",
    unavailable: "Näyttö avautuu vain palvelimella, jolle Bläkkiskili on lisätty.",
  },
  /** The "Promillet" item of a member's apps menu (src/discord/commands.ts memberPermillesText). */
  member: {
    command: "Promillet",
    permilles: "<b>{chat_title}</b>\nKäyttäjä...‰ (annoksia 12h/24h)\n\n{line}",
    not_member: "{name} ei ole ryhmän <b>{chat_title}</b> listauksissa. Ryhmään liitytään komennolla /moro.",
    no_group: "Palvelimella ei ole vielä ryhmää. Se syntyy, kun joku sanoo /moro.",
  },
  yhdista_usage:
    "Tällä komennolla yhdistät tämän Discord-tilin tunnukseen, jonka olet luonut toisessa palvelussa. Luo siellä yhdistämiskoodi asetuksista ja anna täällä <code>/yhdista KOODI</code>.",
  help:
    "Bläkkiskili auttaa sinua ja ystäviäsi seuraamaan rippauksesi (lue: promillejesi) tasoa. Vastaukseni näkyvät vain sinulle, paitsi palvelimen yhteiset listaukset.\n\nLuo ensimmäiseksi tunnus komennolla /tunnus. Sen jälkeen voit kellottaa juomia valikosta /start tai komennolla /juoma, joka myös hakee Alkon valikoimasta. Palvelin on oma ryhmänsä: /moro liittää sinut sen listauksiin, ja /promillet kertoo kaikkien liittyneiden rippitasot.\n\nKaikki komennot: /komennot",
  /** Modal titles and field labels (max 45 characters). */
  forms: {
    search: { title: "Hae Alkosta", query: "Tuotteen nimi (ja halutessasi määrä)", placeholder: "karhu 50 cl" },
    amount: { title: "Muu määrä", amount: "Määrä", placeholder: "33 cl" },
    custom_drink: { title: "Oma juoma", drink: "Määrä (cl) ja vahvuus (%)", placeholder: "33 4.7" },
    late: {
      title: "Jälkikellotus",
      hours: "Montako tuntia sitten aloitit?",
      drinks: "Juomat: määrä (cl) ja vahvuus (%)",
      placeholder: "33 4.7 33 4.7 4 40",
    },
    weight: { title: "Paino", weight: "Paino (kg)" },
    height: { title: "Pituus", height: "Pituus (cm)" },
    name: { title: "Oma nimi", name: "Nimi (2–32 merkkiä)" },
    register: {
      title: "Luo tunnus",
      weight: "Paino (kg)",
      height: "Pituus (cm)",
      gender: "Sukupuoli",
      terms: "Olen lukenut ja hyväksyn käyttöehdot",
      terms_description: "Ehdot ovat yllä. Ilman hyväksyntää tunnusta ei luoda.",
    },
    barcode: {
      title: "Viivakoodi",
      number: "Viivakoodin numero",
      photo: "Tai kuva viivakoodista",
      photo_description: "Kuvasta luetaan vain viivakoodin numero, eikä kuvaa tallenneta.",
    },
    product: {
      title_add: "Lisää tuote",
      title_edit: "Muokkaa tuotetta",
      name: "Nimi",
      amount: "Koko (cl) ja vahvuus (%)",
      amount_placeholder: "33 4.7",
      kcal: "Energia (kcal / 100 ml, vapaaehtoinen)",
    },
    report: { title: "Ilmoita virheestä", message: "Mikä tuotteessa on vialla?" },
  },
} as const;

export type DiscordStrings = Widen<typeof D_FI>;

/** The Discord bot's own texts in the language of the interaction being handled. */
export const D: DiscordStrings = localized({ fi: D_FI, en: D_EN, sv: D_SV });

/** Both languages' tables, for what must carry every language at once (Discord's command descriptions, tests). */
export const STRINGS = { fi: FI, en: EN, sv: SV } as const;
export const DISCORD_STRINGS = { fi: D_FI, en: D_EN, sv: D_SV } as const;
