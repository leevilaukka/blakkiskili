// The bots' texts in Swedish: the same keys and placeholders as the Finnish source in strings.ts
// (FI), which the type checker and test/i18n.test.ts enforce. Telegram HTML, filled with fmt().
// Command names stay Finnish (/tunnus, /moro, …): they are the same for everyone.
// Emoji are written out here (not E): importing strings.ts would make the two modules a cycle.
// Written in the register of Swedish in Finland: informal "du", Alko and the Finnish authorities'
// own Swedish words (Alko, Dataskyddsombudsmannens byrå, Trafiksäkerhetsverket).
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; translated December 2026.

import type { DiscordStrings, PlatformNames, Strings } from "./strings.ts";

export const PLATFORM_NAMES_SV: PlatformNames = {
  telegram: "Telegram",
  discord: "Discord",
  google: "Google",
  microsoft: "Microsoft",
  github: "GitHub",
  passkey: "Passkey",
};

export const SV: Strings = {
  drink_responses: [
    "Bäää.",
    "Mot nya höjder.",
    "Kom ihåg att dricka vatten!",
    "Morgonen börjar med A.",
    "Kom ihåg att dricka vatten!",
    "Drick sprit, sprit är gott.",
    "Fart är fart.",
    "Lörs lärä, sprit!",
    "Kom ihåg att dricka vatten!",
    "Bäää-ra bra!",
  ],

  jam_share: {
    title: "Snabbinbjudan till gruppen {group}",
    text: "Gå med i gruppen <b>{group}</b> i Bläkkiskili. Inbjudan gäller till {until}.",
    text_open: "Gå med i gruppen <b>{group}</b> i Bläkkiskili.",
    button: "Gå med i gruppen",
  },
  yes: "Ja",
  no: "Nej",
  back: "« Tillbaka",
  male: "Man",
  female: "Kvinna",
  standard_drinks: "{n} portioner",

  site: {
    discord_server: "Discord-server",
    discord_user: "Discord-användare",
    telegram_group: "Telegram-grupp",
    telegram_user: "Telegram-användare",
    former_member: "Tidigare medlem",
  },

  language: {
    button: "🌐 Kieli · Language · Språk",
    title: "Kieli · Language · Språk",
    on_select:
      "Valitse kieli, jolla vastaan sinulle. Ryhmissä puhun aina suomea.\n\nChoose the language I use with you. In groups I always speak Finnish.\n\nVälj vilket språk jag använder med dig. I grupper talar jag alltid finska.",
    names: { fi: "🇫🇮 Suomi", en: "🇬🇧 English", sv: "🇸🇪 Svenska" },
    current: "✅ {name}",
    changed: "Språket har ändrats: svenska.",
  },

  chart: {
    title: "Promillediagram",
    title_of: "Promillediagram feat. {name}",
    night_title: "{Weekday}-kväll feat. {name}",
    prev: "‹ Föregående",
    next: "Nästa ›",
    all: "Alla",
    axis_permilles: "Promille",
    axis_time: "Tid",
    now: "nu",
    forecast: "prognos",
    subtitle: "Uppskattad alkoholhalt i blodet · {date} kl. {time}",
    subtitle_range: "Uppskattad alkoholhalt i blodet {from} – {to} · talen är toppvärden",
    at: "{date} kl. {time}",
  },

  links: {
    open_site: "Öppna Bläkkiskili",
    open_data: "Öppna nedladdningen",
    open_group: "Öppna gruppens sida",
    here: "här",
  },

  contact: {
    source: " Källkod: {url}.",
    version_link: ' Version: <a href="{url}">{short}</a>.',
    version_code: " Version: <code>{short}</code>.",
    maintainer: "\n\nAdministratör: {who}.",
    maintainer_telegram: "\n\nAdministratör: {who}. Frågor, idéer och buggrapporter kan skickas direkt på Telegram.",
  },

  short_permilles: "<b>Nu:</b> {permilles}‰ - <b>30 min:</b> {permilles30Min}‰",
  long_permilles:
    "<b>Nu:</b> {permilles}‰ - <b>30 min:</b> {permilles30Min}‰.\nDet finns {grams} gram alkohol i ditt blod, vilket motsvarar {standard_drinks} portioner. Du är nykter om {hours} h {minutes} min.\n\nDe senaste tre dygnens händelser:\n{drink_list}",

  header: "🐐 <b>Bäää - {title}</b> 🐐\n\n",
  header_permilles: "<b>Nu:</b> {permilles}‰ - <b>30 min:</b> {permilles30Min}‰\n\n",

  user404: "Registrera dig först: öppna /start i ett privat meddelande till mig och välj Skapa konto, eller använd kommandot /tunnus.",
  user404_group: "Registrera dig först genom att skicka /start till mig i ett privat meddelande.",
  terms_required: "Godkänn först användarvillkoren: skapa ditt konto på nytt med kommandot /tunnus.",
  use_only_in_private: "Använd kommandot bara i ett privat meddelande till mig!",
  use_only_in_chats: "Använd kommandot bara i grupper!",
  start_in_group: "Hej! Skicka /moro till gruppen så kommer du med på dess listor. Om du inte har något konto ännu, skicka först /start till mig i ett privat meddelande.",
  unauthorized: "Ingen behörighet.",
  error: "Allvarligt fel! Börja om från början med kommandot, då brukar det gå över.",
  unknown_text: "Va? Öppna menyn med /start eller läs hjälpen med /help.",
  restricted: {
    until: "till {date}",
    forever: "tills vidare",
    all: "🚫 En administratör har spärrat användningen av ditt konto {when}.\n\nDu kan ändå ladda ner alla dina uppgifter med /tiedot, läsa hjälpen och dataskyddsbeskrivningen (/help) och radera ditt konto.",
    products: "🚫 En administratör har förbjudit dig att lägga till och redigera produkter {when}.",
    reports: "🚫 En administratör har förbjudit dig att skicka felrapporter {when}.",
    delete_button: "🗑 Radera kontot",
    help_button: "ℹ Hjälp och dataskydd",
    cooldown: "Ta det lugnt! 🐐 Du har skickat för många meddelanden gång på gång, så jag svarar igen om cirka {minutes} min.",
    flood: "Ta det lugnt! 🐐 För många meddelanden på kort tid, försök igen om en stund.",
  },

  start: {
    title: "Bläkkiskili",
    on_select:
      "Det finns {grams} gram alkohol i ditt blod, vilket motsvarar {standard_drinks} portioner. Du är nykter om {hours} h {minutes} min.{energy}{drink_list}",
    drinks3h: "\n\n<b>De senaste tre timmarnas händelser:</b>\n{list}",
    on_select_nonuser:
      "Bläkkiskili hjälper dig och dina vänner att hålla koll på hur berusade ni är (läs: er promille). Skapa först ett konto genom att välja <b>Skapa konto</b>. När kontot är skapat kan du börja logga drycker från dryckesmenyn, och jag ger dig uppskattningar av din promille. Du kan också lägga till mig i en grupp, och då visar jag med kommandot /promillet allas nivåer i gruppen. Var och en i gruppen måste dock säga /moro i gruppen för att komma med på listan.\n\nAnvände du den gamla Bläkkisvuohi? Du kan ta med dina uppgifter genom att välja <b>Importera gamla uppgifter</b>.\n\nNär du har ett konto kan du använda Bläkkiskili också via <a href=\"https://blakkiskili.party\">webbgränssnittet</a>, som erbjuder några extra funktioner, till exempel en dryckesdagbok och gruppdiagram på stor skärm. Inloggningslänken får du med kommandot /web.",
  },

  juo: {
    button: "🥂 Drick",
    title: "Drick",
    drinks1h: "<b>Den senaste timmens händelser:</b>\n{list}\n\n",
    on_select:
      "Välj din dryck i menyerna nedan. Om du inte hittar det du söker, tryck på <b>Egen dryck</b>. Om du har glömt att logga drycker kan du lägga till dem i efterhand med <b>Efterloggning</b>. Om du av misstag loggade fel dryck, välj <b>Ångra</b>. De nedersta knapparna är genvägar: dina egna <b>Favoriter</b> och de två senaste dryckerna.",
    on_drink: "{drink_response}\n\nDrycken sparades: {drink}{energy}",
    miedot: { button: "🍻 Öl och cider", title: "Öl och cider", on_select: "Välj en öl, cider eller long drink." },
    viinit: { button: "🍷 Vin", title: "Vin", on_select: "Välj ett vin." },
    shotit: { button: "🥃 Shots", title: "Shots", on_select: "Välj en shot." },
    oma: {
      button: "📝 Egen dryck",
      title: "Egen dryck",
      on_select: "Logga din egen dryck. {help}",
      help: "Skriv drycken som centiliter och procent.\nT.ex.\n<code>33cl 5.1%</code>, eller <code>33 5.1</code>",
      error_words: "För många eller för få ord. {help}",
      error_cl: "Centilitrarna är inte ett tal. {help}",
      error_vol: "Procenten är inte ett tal. {help}",
      error_exceeds: "Mängden ren alkohol är för stor. Kontrollera siffrorna.",
      description: "Egen dryck - {cl}cl {vol}%",
    },
    favorites: {
      button: "⭐ Favoriter",
      title: "Favoriter",
      on_select:
        "Favoriter är dina egna genvägar: ett tryck loggar drycken igen med samma mängd. De finns också i Drick-menyn. Du kan ha högst {max} favoriter.\n\nFör att göra den dryck du loggade senast till en favorit, välj <b>Lägg till senaste drycken</b>. Välj en favorit så kan du logga den, välja en annan mängd eller ta bort den.",
      empty: "Du har inga favoriter ännu.",
      add_button: "➕ Lägg till senaste drycken",
      remove_button: "🗑 Ta bort från favoriterna",
      log_button: "Logga",
      detail: "<b>{name}</b>\n\nLogga drycken som den är eller välj en annan mängd av samma produkt. Du kan också ta bort favoriten.",
      added: "Lades till i favoriterna: {name}",
      exists: "{name} finns redan bland favoriterna.",
      full: "Du kan ha högst {max} favoriter. Ta först bort någon.",
      no_drinks: "Du har inte loggat några drycker ännu, så det finns inget att lägga till.",
      removed: "Favoriten togs bort: {name}",
      gone: "Favoriten hittades inte.",
    },
    mixes: {
      button: "🍹 Mina drinkar",
      title: "Mina drinkar",
      on_select: "Ett tryck loggar drinken. Drinkar görs av delar och redigeras på webbplatsen: Lägg till dryck → Egen dryck → <b>Gör en drink av delar</b>.",
      gone: "Drinken hittades inte.",
    },
    late: {
      button: "⏱ Efterloggning",
      title: "Efterloggning",
      on_select:
        "Med efterloggning kan du logga glömda drycker flera timmar i efterhand.\n\nHur långt bakåt vill du mata in glömda drycker? Ange tidsrymden i timmar.\n\nTill exempel två och en halv timme: <b>2.5</b>\nEn timme och 15 minuter: <b>1.25</b>",
      hours_error: "Fel antal timmar. Ange ett värde mellan 0 och 24.",
      input_drinks:
        "Skriv drycker i följande form:\nCentiliter Volymprocent.\nTill exempel: <code>33 4.7</code>\n\nSkilj olika drycker åt med radbrytning, eller skriv flera meddelanden.",
      words_error: "Antalet ord måste vara ett jämnt tal.",
      drink_error: "Kontrollera centilitrarna och volymprocenten för drycken {drink}!",
      out_of_limits: "Kontrollera centilitrarna och volymprocenten för drycken {drink}: mängden alkohol överskrider gränserna!",
      drinks_correct:
        "{count} dryck(er) inmatade. Du kan fortsätta lägga till drycker eller trycka på <b>Spara</b> för att logga de inmatade dryckerna.\n\nHittills inmatade drycker:\n{list}",
      drink_name: "Efterloggning",
      save: "💾 Spara",
      saved: "{drink_response} {count} drycker efterloggades!\n\n{short}",
      nothing_to_save: "Inga drycker att spara. Börja efterloggningen från början.",
    },
    undo: {
      button: "❌ Ångra",
      title: "Ångra",
      on_select:
        "Du är på väg att ångra den dryck du drack senast. Är du säker?\n\nDryck som ångras:\n<b>Namn:</b> {name}\n<b>Dracks:</b> {created}",
      no_drinks: "Inga drycker att ångra.",
      success:
        "Ångrat. Du är nu bara <b>{permilles}‰</b> berusad, och om 30 min <b>{permilles30Min}‰</b>.",
    },
  },

  search: {
    button: "🔎 Sök hos Alko",
    title: "Sök hos Alko",
    prompt:
      "Skriv dryckens namn, t.ex. <code>karhu</code>, <code>lapin kulta</code> eller <code>jallu</code>. Du kan lägga till en mängd på slutet, t.ex. <code>jallu 3 cl</code>. Sökningen täcker Alkos sortiment (uppgifter: <a href=\"https://alkometriikka.fi\">Alkometriikka</a>). Du kan också skicka en bild av streckkoden eller skriva dess siffror.",
    results: "Träffar för <b>{q}</b>. Du kan också skriva en ny sökning.",
    none: "Inga träffar för <b>{q}</b>. Prova ett annat namn eller använd knappen <b>Egen dryck</b>.",
    product: "<b>{name}</b>\n{details}\n\nVälj mängd:",
    product_link: "Mer information hos Alkometriikka",
    alko_link: "På Alkos sida",
    price: "Hos Alko {price} / {size}",
    per_standard_drink: "{price} / portion",
    gone: "Produkten finns inte längre i sortimentet. Sök på nytt.",
    custom_button: "✏️ Annan mängd",
    custom_prompt:
      "<b>{name}</b> ({abv} %)\n\nSkriv mängden du dricker, t.ex. <code>3 cl</code>, <code>25</code> (= cl) eller <code>0,5 l</code>.",
    custom_invalid: "Jag förstod inte mängden.",
    custom_too_much: "Mängden är för stor för en enda dryck (sökning <b>{q}</b>). Kontrollera talet.",
    more: "🔎 Sök mer",
    to_menu: "🥂 Drick-menyn",
    inline_register: "Skapa först ett konto",
    inline_private: "Logga drycker privat",
    inline_unavailable: "Sökningen är inte tillgänglig just nu",
    feedback_off:
      "Drycken sparades inte: botens inline-feedback är avstängd. Använd sökningen i Drick-menyn.\n\n(För administratören: BotFather → /setinlinefeedback → Enabled.)",
  },

  energy: {
    session: "Dryckerna ikväll innehåller cirka <b>{kcal}</b> kcal.{unknown}",
    unknown: " Energiuppgift saknas för {count} drycker.",
  },

  barcode: {
    title: "Streckkod",
    found: "Streckkoden <code>{ean}</code> hör till den här produkten.",
    gone: "Streckkoden <code>{ean}</code> hör till en produkt som inte längre finns i Alkos sortiment. Om produkten säljs någon annanstans kan du lägga till den själv.",
    found_custom: "Streckkoden <code>{ean}</code> hör till den här produkten som en användare har lagt till.",
    alcohol_free: "Streckkoden <code>{ean}</code> hör till produkten <b>{name}</b>, men den är alkoholfri (under 1 %), så den kan inte loggas som dryck.",
    unknown: "Alko känner inte till streckkoden <code>{ean}</code>. Du kan söka produkten på namn, eller om den till exempel är en produkt från en vanlig butik, lägga till den själv.",
    invalid: "Jag kände inte igen streckkoden. Skicka siffrorna eller en tydlig bild av streckkoden.",
    no_code_in_photo: "Jag hittade ingen streckkod i bilden. Försök igen närmare och i jämnt ljus, eller skriv siffrorna.",
    photo_failed: "Det gick inte att läsa bilden. Skriv streckkodens siffror.",
    off: "Streckkoder är inte i bruk.",
    rate_limited: "Det har nyss sökts upp många streckkoder. Försök igen om en stund.",
    unavailable: "Sökningen av streckkoden <code>{ean}</code> lyckades inte just nu. Försök igen senare.",
  },

  custom: {
    add_button: "➕ Lägg till produkt",
    edit_button: "✏️ Redigera produkten",
    delete_button: "🗑 Ta bort produkten",
    skip_button: "Hoppa över",
    title_add: "Lägg till produkt",
    title_edit: "Redigera produkten",
    kind_prompt:
      "Du lägger till en produkt för streckkoden <code>{ean}</code>. Produkten syns för alla som läser samma streckkod, så skriv uppgifterna från förpackningen.\n\nVilken sorts dryck är det?",
    kind_prompt_edit: "Du redigerar produkten <b>{name}</b> med streckkoden <code>{ean}</code>.\n\nVilken sorts dryck är det?",
    kinds: { olut: "🍺 Öl, cider eller long drink", viini: "🍷 Vin", kuohu: "🥂 Mousserande vin", vakeva: "🥃 Sprit", muu: "🍹 Annat (blandning, färdig dryck…)" },
    name_prompt: "Skriv produktens namn, t.ex. <code>Lapin Kulta IVA</code>.{current}",
    name_error: "Namnet ska vara 1–60 tecken.",
    amount_prompt:
      "Skriv storleken och alkoholhalten för en burk eller flaska, t.ex. <code>33cl 4.5%</code> eller <code>0,5l 5.3</code>.{current}",
    amount_error: "Jag förstod inte. Skriv storlek och procent, t.ex. <code>33cl 4.5%</code>.",
    size_error: "Storleken ska vara 1 cl – 5 l.",
    abv_error: "Alkoholhalten ska vara 1–99 %.",
    no_serving: "Av den här går det inte att få en rimligt stor portion. Kontrollera storleken och procenten.",
    kcal_prompt:
      "Om det står en energimängd på förpackningen, skriv den i kilokalorier per 100 milliliter, t.ex. <code>43</code>. Annars trycker du på Hoppa över.{current}",
    kcal_error: "Skriv kilokalorierna per 100 ml som ett tal (0–999), eller tryck på Hoppa över.",
    current: "\n\nNu: <b>{value}</b>",
    saved: "Produkten sparades. Streckkoden <code>{ean}</code> öppnar den nu för alla.",
    updated: "Produkten uppdaterades.",
    not_allowed: "Bara den som lade till produkten eller en administratör kan ändra den.",
    in_catalogue: "Streckkoden <code>{ean}</code> finns i Alkos sortiment, så en egen produkt kan inte läggas till för den.",
    too_many: "Du har redan lagt till {max} produkter, fler kan inte läggas till. Administratörerna kan verifiera ditt konto, och då finns ingen gräns.",
    full: "Så många produkter har redan lagts till att nya inte kan läggas till just nu. Säg till administratörerna.",
    gone: "Produkten finns inte längre. Läs streckkoden på nytt.",
    delete_confirm: "Ska produkten <b>{name}</b> med streckkoden <code>{ean}</code> tas bort för alla? Redan loggade drycker finns kvar.",
    deleted: "Produkten togs bort.",
    details: "{kind} · {abv} %",
    added_by_users: "Produkt som en användare har lagt till, finns inte i Alkos sortiment. Streckkod <code>{ean}</code>",
    kind_names: { olut: "Öl, cider eller long drink", viini: "Vin", kuohu: "Mousserande vin", vakeva: "Sprit", muu: "Annat" },
    report_button: "⚠️ Anmäl fel",
    title_report: "Anmäl fel",
    report_prompt:
      "Vad är fel med produkten <b>{name}</b> (streckkod <code>{ean}</code>)? Skriv kort, t.ex. <code>procenten är 5,5 och inte 4,5</code>. Meddelandet går till administratörerna, som rättar produkten.",
    report_error: "Skriv ett meddelande på högst 300 tecken.",
    report_sent: "Tack! Anmälan skickades till administratörerna.",
    report_too_many: "Du har redan många obehandlade anmälningar. Försök igen när administratörerna har behandlat dem.",
    report_admin:
      "⚠️ <b>Felanmälan om en produkt som en användare lagt till</b>\n\n<b>{name}</b>\n{kind} · {size} cl · {abv} %\nStreckkod <code>{ean}</code>\n\n{rest}",
    report_admin_page: "Läs meddelandet, rätta produkten och kvittera anmälan på administrationssidan:\n{link}",
    report_admin_message: "<b>Meddelande:</b> {message}\n\nRätta produkten genom att skanna streckkoden för boten.",
    limit_admin:
      "🔒 <b>{name}</b> försökte lägga till en streckkodsprodukt, men har redan {count} produkter, så gränsen är nådd.\n\nOm hens produkter är i skick, verifiera hen på administrationssidan, så finns ingen gräns.{link}",
    full_admin:
      "🔒 <b>Användarna har lagt till {count} produkter</b>, så den gemensamma gränsen är nådd: bara administratörer och verifierade tillägare kan lägga till nya.\n\nGå igenom produkterna på administrationssidan.{link}",
    admin_link: "\n{link}",
    verified_user:
      "✅ <b>Ditt konto har verifierats!</b>\n\nEn administratör har verifierat dig som tillägare av streckkodsprodukter, så du kan nu lägga till produkter utan gräns. Tack för de bra produkterna!",
  },

  asetukset: {
    button: "⚙ Inställningar",
    title: "Inställningar",
    on_select: "I inställningarna kan du redigera ditt konto, välja språk, ladda ner dina uppgifter eller radera ditt konto.",
    muokkaa: {
      button: "👤 Redigera kontot",
      on_select:
        "Här kan du redigera kontots vikt, längd och kön samt byta smeknamn.\n\nNuvarande uppgifter:\n<b>Smeknamn:</b> {name}\n<b>Vikt:</b> {weight}kg\n<b>Längd:</b> {height}cm\n<b>Kön:</b> {gender}\n<b>Kontot skapat:</b> {created}",
      paino: { button: "⚖ Ändra vikten", on_select: "<b>Vikt nu:</b> {weight}kg\n\nAnge din nya vikt som ett heltal.", changed: "Vikten ändrades!" },
      pituus: { button: "📏 Ändra längden", on_select: "<b>Längd nu:</b> {height}cm\n\nAnge din nya längd som ett heltal.", changed: "Längden ändrades!" },
      sukupuoli: {
        button: "♀♂ Ändra könet",
        on_select: "<b>Kön nu:</b> {gender}\n\nVälj ditt nya biologiska kön nedan:",
        changed: "Könet ändrades!",
      },
      weight_error: "Vikten ska vara ett heltal mellan 20 kg och 250 kg.",
      height_error: "Längden ska vara ett heltal mellan 120 cm och 240 cm.",
    },
    nimi: {
      button: "🔃 Byt namn",
      on_select:
        "<b>Namn nu:</b> {name}\n\nDitt namn kan följa Telegram eller Discord, eller så kan du skriva ett eget. Det syns i webbgrupper och i dina egna diagram. I Telegram- och Discord-grupper syns alltid ditt namn på den plattformen.",
      follow: "{platform}: {name}",
      own: "Eget namn",
      prompt: "Skriv ditt nya namn (2–32 tecken).",
      error: "Namnet ska vara 2–32 tecken, och det får inte börja med @.",
      follows: "Ditt namn är nu <b>{name}</b> och hålls detsamma som på {platform}.",
      typed: "Ditt namn är nu <b>{name}</b>.",
    },
    kuvaaja: {
      button: "📊 Diagrammets namn: {choice}",
      on_select:
        "Välj vilket namn som syns i /kuvaaja-diagrammen.\n\n<b>Riktigt namn:</b> {full}\n<b>Användarnamn:</b> {username}\n\nNu valt: {now}. Om du inte har något användarnamn visas det riktiga namnet.",
      full: "riktigt namn",
      username: "användarnamn",
      changed: "Diagrammets namn ändrades!",
    },
    tiedotteet: {
      button: "📣 Nyheter",
      on_select:
        "Nyheterna berättar om stora förändringar i Bläkkiskili. När de skickas som meddelanden får du dem av mig på Telegram, som privat meddelande på Discord eller som webbläsarens avisering, om du har tagit aviseringar i bruk. Är det avstängt ser du dem först nästa gång du använder boten eller webbplatsen.\n\nVarningar om ditt konto, till exempel innan ett oanvänt konto raderas, kommer i vilket fall som helst.\n\nNyheterna som meddelanden: <b>{now}</b>",
      on: "på",
      off: "av",
      turn_on: "Skicka nyheterna som meddelanden",
      turn_off: "Skicka inte nyheterna som meddelanden",
      turned_on: "Nyheterna kommer nu som meddelanden.",
      turned_off: "Nyheterna skickas inte längre som meddelanden.",
    },
    data: { button: "📥 Ladda ner mina uppgifter" },
    vanhat: {
      button: "🗑 Gamla drycker",
      on_select:
        "Jag kan radera dina gamla drycker automatiskt, också sådana som du importerar senare. Även alkometermätningar och morgnarnas anteckningar från samma tid raderas.\n\nRadering av gamla drycker: <b>{now}</b>",
      off: "av",
      older: "äldre än {age}",
      choose: "Radera äldre än {age}",
      months: "{n} månader",
      years: "{n} år",
      counts: "drycker {drinks}, mätningar {readings}, morgnarnas anteckningar {mornings}",
      confirm:
        "Vill du radera drycker, mätningar och morgnarnas anteckningar som är äldre än {age}, nu och automatiskt i fortsättningen?\n\nRaderas nu: <b>{counts}</b>. De kan inte återställas. Gamla årsöversikter blir tomma, och en kalibrerad modell kan bytas till standardmodellen.",
      turned_on: "Valet har sparats. Raderades: {counts}.",
      turned_off: "Gamla drycker raderas inte längre automatiskt.",
      turn_off: "Radera inte gamla",
    },
    nimettomyys: {
      button: "📺 Synlighet på skärmar",
      on_select:
        "Med en grupps skärmlänk kan gruppmedlemmarnas namn och promille visas till exempel på en tv eller någon annan gemensam skärm. Du kan synas där under namnet <b>Namnlös 1, 2, …</b>, och då syns din promille ändå, eller lämna dig helt utanför skärmarna. Gruppmedlemmarna ser ditt namn och din promille i vilket fall som helst, t.ex. med kommandot /promillet.\n\nValet gäller per grupp och det berättas inte för gruppen. Tryck på en grupp för att byta: med namn → namnlös → inte på skärmar.",
      none: "Du är inte med i någon grupp ännu. Säg /moro i en grupp.",
      hidden: "🙈 {name}: namnlös",
      absent: "🚫 {name}: inte på skärmar",
      shown: "👤 {name}: med namn",
      unnamed: "Grupp utan namn",
    },
    linkit: {
      button: "🔗 Kopplade tjänster",
      on_select:
        "Du kan använda samma konto från flera tjänster (t.ex. Telegram och Discord). Till ditt konto är kopplat:\n{list}\n\nKoppla en ny tjänst genom att skapa en kod och skicka den till Bläkkiskili-boten i den andra tjänsten.",
      item: "- {platform}",
      item_current: "- {platform} (den här)",
      create: "🔑 Skapa kopplingskod",
      code:
        "Din kopplingskod är <code>{code}</code>\n\nSkicka meddelandet <code>/yhdista {code}</code> till Bläkkiskili-boten i den andra tjänsten. Koden fungerar en gång och går ut om {minutes} minuter. Ge inte koden åt andra: med den kommer man in på ditt konto.",
      unlink: "Koppla bort {platform}",
      unlink_confirm:
        "Ska {platform} kopplas bort från ditt konto? Dina uppgifter finns kvar, men du kan inte använda kontot därifrån förrän du kopplar ihop det på nytt.",
      unlinked: "{platform} kopplades bort.",
    },
    poista: {
      button: "🗑 Radera kontot",
      on_select:
        "Du håller på att radera ditt konto. Om du godkänner raderas alla uppgifter om dig ur Bläkkiskilis databas, och du kan inte längre listas i några listor.\n\nDu kan först ladda ner dina uppgifter med kommandot /data.\n\nÄr du säker på att du vill radera ditt konto?",
      double_confirm: "Är du helt säker? Alla dina uppgifter <b>raderas</b> om du klickar ja.",
      canceled: "Du avbröt raderingen av kontot.",
      deleted: "Alla dina uppgifter har nu raderats. Ha en lugn bakfylla.",
    },
  },

  register: {
    button: "🌟 Skapa konto",
    title: "Skapa konto",
    pick_language:
      "Välj språk och tryck sedan på <b>Skapa konto</b>.",
    on_select:
      "Du behöver ett konto för att använda största delen av botens funktioner. För alkoholräknaren behöver jag följande uppgifter: vikt, längd och kön.\n\nBörja med att ange din vikt i kilogram som ett heltal:",
    weight_error: "Ange vikten på nytt. Vikten ska vara ett heltal mellan 20 kg och 250 kg.",
    height: "Vikten är angiven. Ange nu längden i centimeter:",
    height_error: "Ange längden på nytt. Längden ska vara ett heltal mellan 120 cm och 240 cm.",
    gender: "Längden är angiven. Välj nu biologiskt kön:",
    terms: "Könet är angivet.\n\n{terms}\n\nHar du läst och godkänt användarvillkoren?",
    terms_rejected: "Läs användarvillkoren och godkänn dem innan du kan använda andra kommandon.",
    updated: "Du har redan registrerat dig. Uppgifterna uppdaterades.",
    created:
      "Hej {name}! Ditt konto skapades. Kom ihåg att alla siffror jag ger bara är uppskattningar och inte helt går att lita på.\n\nOch så var det dags att dricka!",
  },

  // The private menu's Web (node w) and the web groups under it (g).
  verkko: {
    button: "🌐 Webben",
    title: "Webben",
    on_select: "Öppna Bläkkiskilis webbplats, eller välj <b>Grupper</b> för att se dina webbgruppers promille här.",
    open: "🌐 Öppna webbplatsen",
  },
  ryhmat: {
    button: "👥 Grupper",
    title: "Grupper",
    on_select: "Välj en webbgrupp för att se medlemmarnas promille. För Telegram- och Discord-grupper, använd /promillet i gruppen.",
    none: "Du är inte med i någon webbgrupp. För Telegram- och Discord-grupper, använd /promillet i gruppen.",
  },

  tilastoja: {
    button: "📊 Statistik",
    title: "Statistik",
    on_select:
      "Välj vilken statistik du vill se i menyerna nedan. <b>Konsumtion</b> ger dig siffror om din totala konsumtion och <b>Drack jag</b> listar de drycker som loggats under de senaste 3 dygnen.",
    kulutus: {
      button: "Konsumtion",
      text: "Under <b>{day_count}</b> dagar har du fått i dig <b>{grams}</b> gram alkohol, vilket motsvarar <b>{standard_drinks}</b> portioner. I genomsnitt har du druckit <b>{avg}</b> portioner per dag.",
      energy: "\n\nDryckerna innehöll cirka <b>{kcal}</b> kcal energi.{unknown}",
      hint: "\n\nOm du vill veta din konsumtion den senaste tiden, skriv antalet dagar som ett tal.",
      days: (n: number) => (n === 1 ? "1 dag" : `${n} dagar`),
    },
    otinko: { button: "Drack jag", text: "De senaste tre dygnens händelser:\n\n{list}" },
  },

  import: {
    button: "📥 Importera gamla uppgifter",
    title: "Importera gamla uppgifter",
    intro:
      "Du kan ta med uppgifter från den gamla Bläkkisvuohi. Ladda ner dem från den gamla boten med kommandot /data och skicka filerna du får hit: <b>user.csv</b>, <b>drinks.csv</b> och vid behov <b>groups.csv</b>. En zip-fil från den här botens /data eller från webbplatsen går bra som den är.\n\nJag kontrollerar att filerna är dina: de passar bara det Telegram-konto som de laddades ner med.\n\n{terms}\n\nHar du läst och godkänt användarvillkoren?",
    send_files: "Tack! Skicka nu filerna (user.csv, drinks.csv, groups.csv) eller en zip-fil i den här chatten. Du kan skicka dem tillsammans eller var för sig. Avsluta med kommandot /start.",
    not_in_flow: "Om du vill importera dina gamla uppgifter, börja med kommandot /tuo.",
    user_created: "Kontot skapades med de gamla uppgifterna (vikt, längd, kön).",
    user_updated: "Kontots uppgifter uppdaterades med de gamla uppgifterna (vikt, längd, kön).",
    drinks: "Dryckeshistoriken importerades: {inserted} drycker lades till, {duplicates} fanns redan, {invalid} felaktiga rader hoppades över.",
    groups: "{groups} gruppmedlemskap sparades. Du kommer med på gruppens listor automatiskt när den nya boten används i gruppen för första gången.",
    waiting_for_user: "Jag fick filen, men jag behöver först filen user.csv för att kunna skapa ditt konto. Jag sparar den här tills dess.",
    not_yours: "Filen är inte din: den har laddats ner med ett annat Telegram-konto. Ingenting importerades.",
    unknown_format: "Jag kände inte igen filen. Skicka user.csv, drinks.csv eller groups.csv som laddats ner med den gamla Bläkkisvuohis /data-kommando, eller en zip-fil som innehåller dem.",
    empty: "Filen är tom.",
    invalid_profile: "Uppgifterna i user.csv (vikt, längd eller kön) är inte giltiga. Skapa kontot för hand genom att välja Skapa konto, och importera sedan drinks.csv.",
    no_account: "Skapa först ett konto (eller skicka user.csv), så kan jag importera dryckerna.",
    parse_error: "Det gick inte att läsa filen. Är det säkert en CSV-fil?",
    barcodes: "Du behöver inte importera barcodes.csv: streckkodsprodukterna du har lagt till finns redan i boten för alla att använda.",
    reports: "product_reports.csv kan inte importeras: den listar bara felanmälningar som administratörerna ännu inte har behandlat.",
    too_big: "Filen är för stor.",
    bad_zip: "Zip-paketet gick inte att öppna. Är det helt?",
    nothing_to_import: "Paketet innehöll inga filer som kan importeras (user.csv, drinks.csv eller groups.csv).",
  },

  changelog: {
    button: "Nyheter",
    title: "Nyheter",
    intro: "Bläkkiskilis viktigaste ändringar, nyaste först. Länkarna inom parentes visar ändringens kod på GitHub.",
    more: "\n\nAlla ändringar: {url}",
    kinds: { new: "Nytt", better: "Förbättrat", fixed: "Fixat" },
  },
  help: {
    button: "ℹ Help",
    title: "Help",
    on_select: "Var behöver du hjälp?",
    site: {
      title: "Kom igång",
      text:
        "<b>Vad är Bläkkiskili?</b>\nDu loggar dina drycker, och Bläkkiskili uppskattar din promille utifrån dem: hur hög den är nu och när uppskattningen når noll. Den räknas ut från din vikt, längd och ditt kön. Den är ingen mätning, så avgör inte utifrån den om du kan köra.\n\n<b>Hur loggar jag en dryck?</b>\nÖppna <b>Drick</b> och tryck på en färdig dryck, sök bland Alkos produkter med namn, läs en streckkod med kameran eller skriv dryckens storlek och styrka under <b>Egen dryck</b>. Uppskattningen på startsidan stiger så småningom när alkoholen tas upp.\n\n<b>Jag glömde logga en dryck, vad nu?</b>\nVälj under <b>När</b> på sidan Drick när du drack den. Tiden för en redan loggad dryck kan du ändra i Dagbok i dryckens ⋯-meny, och i samma meny kan du radera drycken.\n\n<b>Och om en produkt inte hittas?</b>\nSökningen omfattar Alkos produkter. Andra, till exempel butikernas öl, kan du logga som en färdig dryck eller efter storlek och styrka. Om du läser en streckkod som inte är känd kan du lägga till produkten för alla.\n\n<b>Hur får jag med vännerna i samma diagram?</b>\nSkapa en grupp på sidan Grupper och skicka en snabbinbjudan till vännerna från gruppens sida. Medlemmarna ser varandras namn, promilleuppskattningar och antal portioner. På gruppens sida väljer du också om du syns på gruppens skärmar med namn, anonymt eller inte alls.\n\n<b>Hur får jag mina uppgifter eller raderar dem?</b>\nI Inställningar under <b>Dina uppgifter</b> kan du ladda ner alla dina uppgifter och ta bort ditt konto.",
    },
    bot_title: "Telegram-boten",
    web_note:
      "Resten av hjälpen handlar om Telegram-boten och är densamma som i botens Help-meny. Kommandon som /data eller /nimeton skrivs till boten: på webbplatsen finns samma funktioner på sidorna Drick, Dagbok, Grupper och Inställningar.",
    about_title: "Om tjänsten",
    general: {
      button: "Allmänt",
      title: "Help: Allmänt",
      text:
        "Bläkkiskili hjälper till att uppskatta mängden alkohol i blodet, alltså promillen. Du loggar drycker i boten medan du dricker dem, och boten räknar ut promillen av dryckerna du druckit, med hänsyn till förbränningen. Boten kan också läggas till i en grupp för gruppstatistik.\n\n<b>Användning</b>\n\nAtt använda boten är enkelt. Drycker du druckit loggas från /start-menyn (eller med snabbkommandon, se /komennot) och boten räknar ut promillen genast. För att använda boten <b>behöver du skapa ett konto</b>, så att promilleuppskattningen blir så exakt som möjligt.\n\n<b>Söka en dryck</b>\n\nEn dryck hittas i Alkos sortiment med namn (Sök hos Alko i Drick-menyn) eller med streckkod: skicka mig en bild av produktens streckkod eller skriv streckkodens siffror.\n\n<b>Språk</b>\n\nBotens språk kan bytas till engelska eller svenska i inställningarna (Inställningar → 🌐 Kieli · Language · Språk). I grupper talar boten alltid finska, eftersom meddelandena där är till för alla.",
    },
    faq: {
      button: "FAQ",
      title: "FAQ",
      on_select: "Välj ett av underämnena:",
      juominen: {
        button: "Drickande",
        title: "FAQ: Drickande",
        text:
          "<b>Ska man logga drycken när man öppnar den eller när man druckit upp den?</b>\nDrycker bör loggas när man öppnar dem. Promilleberäkningen utgår från att drycken absorberas till 99 procent på 30 minuter. Dessutom kommer man ihåg att logga drycken bättre när man öppnar den.\n\n<b>Hur exakt är promilleuppskattningen?</b>\nDen är ungefärlig. Över cirka 1,5 ‰ börjar räkneformeln avvika mer. Beräkningen är densamma som i den ursprungliga Bläkkisvuohi.\n\n<b>Vad är en portion?</b>\nEn portion är 12 gram ren alkohol, det finländska måttet: till exempel 33 cl öl (4,7 %), 12 cl vin eller 4 cl sprit (40 %). Annanstans är måttet ett annat: i USA är en portion 14 g och i Storbritannien är en enhet 8 g.",
        bot: "\n\n<b>Jag glömde logga mina drycker, vad nu?</b>\nAnvänd kommandot /jalkikellotus, eller knappen Efterloggning i /start-menyn.\n\n<b>Kan jag söka en dryck med streckkod?</b>\nDet kan du. Skicka mig i ett privat meddelande en bild av streckkoden på en Alko-produkt eller skriv streckkodens siffror, så öppnar jag produkten och du kan logga drycken direkt. Bara streckkodens nummer skickas till Alkometriikka, ingenting som rör dig. Gamla produkter som har tagits bort ur Alkos sortiment hittas inte nödvändigtvis.\n\n<b>Och produkter som Alko inte säljer?</b>\nOm Alko inte känner till streckkoden (till exempel butikernas öl och cider) kan du lägga till produkten själv: namn, storlek och styrka. Den tillagda produkten öppnas med samma streckkod för alla användare. Produkterna sparas bara i den här boten, inte hos Alkometriikka. Om en produkt som någon annan lagt till har ett fel, tryck på <b>Anmäl fel</b> vid produkten, så rättar administratörerna den.",
        // With the website on.
        web: "\n\n<b>Vad gör jag om jag saknar anslutning?</b>\nLogga dryckerna på webbplatsen: den öppnas även utan anslutning om du har loggat in på samma enhet tidigare, och dryckerna sparas med rätt klockslag. Ett meddelande till mig får sin tid först när det lämnar din telefon.",
      },
      ryhmat: {
        button: "Grupper",
        title: "FAQ: Grupper",
        text:
          "<b>Hur går jag med i en grupp eller lämnar den?</b>\nSkriv /moro i gruppen om du vill gå med. Skriv /poistu om du vill lämna gruppen. Om du lämnar Telegram-gruppen eller blir bortplockad därifrån tas du också bort från gruppens listor (i stora grupper säkert bara om boten är gruppens administratör). När du är med i gruppen syns din promillenivå till exempel med kommandot /promillet.\n\n<b>Jag importerade mina gamla uppgifter, måste jag säga /moro igen?</b>\nDet behövs inte om du också importerade filen groups.csv: du läggs automatiskt till i de gamla grupper där du fortfarande är med, när den nya boten används där.\n\n<b>Varför sjunker allas promille i /kuvaaja-bilden i samma takt?</b>\nPromille beskriver alkoholens andel av hela kroppens blod. Alkoholen förbränns snabbare hos tyngre personer, men då är också blodmängden i kroppen i proportion ungefär lika mycket större. Därför sjunker promillen ungefär lika fort hos alla.\n\n<b>Vad berättar /yhteenveto?</b>\nKvällens sammanfattning för nästa morgon: diagram, antalet drycker och portioner, livligaste timmen och, om minst tre drack, de drycker som minst två av dem drack (inte vem som drack vad). Kvällen börjar kl. 12 och fortsätter till nästa dag kl. 12. Före kl. 18 berättar kommandot om gårdagskvällen, från kl. 18 om den pågående.\n\n<b>Sparar Bläkkiskili gruppens meddelanden?</b>\n<b>Nej.</b> Boten ser i gruppen bara de kommandon som riktas till den.",
        web: "\n\n<b>Kan jag dölja mitt namn på skärmlänken?</b>\nDet kan du. Med en grupps skärmlänk kan gruppmedlemmarnas namn och promille visas till exempel på en tv eller någon annan gemensam skärm. Skicka mig i ett privat meddelande /nimeton, så kan du per grupp välja om du syns där under namnet Namnlös 1, 2, … (din promille syns ändå) eller inte alls. Valet berättas inte för gruppen, och det kan också göras på webbplatsen på gruppens sida.\n\n<b>Kan jag se min webbgrupps promille i boten?</b>\nDet kan du. Skicka mig /start i ett privat meddelande och välj <b>Webben</b> och sedan <b>Grupper</b>. Där finns grupperna som skapats på webbplatsen.",
      },
      koodi: {
        button: "Kod",
        title: "FAQ: Kod",
        text:
          "<b>Hur är Bläkkiskili kodat?</b>\nBläkkiskili är skrivet i TypeScript med körmiljön Bun och biblioteket grammY, med SQLite som databas. Det bygger på Joonas Ulmanens (@ultsi) ursprungliga Bläkkisvuohi (https://gitlab.com/ultsi-projects/blakkisvuohi), men underhålls inte av dess upphovsman. Bläkkiskili är licensierat med GPLv3 eller en senare version.{source}{version}{maintainer}",
      },
    },
    privacy: {
      button: "Integritet",
      title: "Help: Integritet",
      summary:
        "<b>Personuppgiftsansvarig</b>\n{controller}\n\n<b>I korthet</b>\n- För promilleuppskattningen sparas vikt, längd, kön och drycker du loggat, samt ditt smeknamn och dina identifierare (vikt, längd, kön, namn och identifierare är krypterade)\n- Grupper du går med i (/moro) ser ditt namn, din promilleuppskattning och antalet portioner. Dina alkometermätningar och morgnarnas anteckningar syns bara för dig\n- Uppgifter om alkoholbruk är hälsouppgifter, så behandlingen grundar sig på ditt uttryckliga samtycke (dataskyddsförordningen, artikel 6.1 a och artikel 9.2 a), som du ger genom att godkänna användarvillkoren. Du kan återkalla det genom att radera ditt konto\n- Uppgifterna sparas tills du raderar dem eller ditt konto.{retention}\n- Servern finns i Finland, och de krypterade säkerhetskopiorna finns i EU\n\n<b>Dina rättigheter</b>\n/tiedot ger dig alla sparade uppgifter, och Inställningar → Radera kontot raderar dem genast. Rättelse eller begränsning av behandlingen kan du be administratören om. Du kan också lämna in ett klagomål till dataombudsmannens byrå (tietosuoja.fi).\n\n<b>Hela dataskyddsbeskrivningen</b>\n{url}",
      prev: "« Föregående",
      next: "Nästa »",
      command_usage:
        "\n\n<b>Botens kommandostatistik</b>\nOm kommandona sparas bara namnet och antalet användningar, inte användaren, gruppen, uppgifter som getts åt kommandot eller meddelandets innehåll. Separat antecknas för en grupp de kvällar då något av botens gruppkommandon har använts i den eller gruppens sida eller skärm har öppnats: bara datumet, inte vem som använde den eller vad, tills gruppen raderas.\n\nPå samma sätt räknas färdiga produktsökningar (skickat sökord eller valt sökresultat) och streckkodssökningar per dag efter var sökningen gjordes och vad resultatet blev, men inte sökordet, streckkoden eller användaren.\n\nFörfrågningar som görs med API-nycklar räknas per dag efter vad som efterfrågades (till exempel promilleuppskattningen) och om det lyckades, men inte nyckeln eller användaren. Administratörerna ser också hur många nycklar det finns och hur många konton som har använt en på sistone, men inte vilka.\n\nAdministratörerna ser också de mest loggade dryckerna efter namn och antal loggningar, men bara drycker som minst tre olika användare har loggat, och inte vem som drack dem.\n\nAv de loggade dryckerna och dagarna då folk gått med ser administratörerna totalantal över hur många som har loggat drycker och kommit tillbaka senare och hur många grupper som är i bruk, men inte vilka personer eller gruppernas namn. Av de grupper som har fört med sig flest nya användare ser de bara plattformen, månaden då gruppen skapades och antalen. När ett konto raderas sparas bara antalet raderade konton enligt månaden då kontot skapades och raderades.",
      text:
        "<b>Personuppgiftsansvarig</b>\n{controller}\n\n<b>Vilka uppgifter samlas in?</b>\n- Smeknamnet och det fullständiga namnet som angetts på Telegram samt ett namn du själv skriver, om du anger ett (krypterade)\n- Ett hashvärde (HMAC) av identifierarna för ditt Telegram-konto och andra tjänster du kopplat till kontot, samt identifierarna krypterade för att meddelanden ska kunna skickas\n- Vikt, längd och kön (krypterade)\n- Det språk som boten och webbplatsen talar med dig (finska, engelska eller svenska): finska i början, och det kan ändras i inställningarna. Om det avviker från ditt Telegram-språk ställer boten in kommandolistan för din chatt på Telegram på det språket\n- Dryckernas alkoholmängder, namn (också på egna drinkar) och tider, uppskattad energimängd och Alkos produktnummer, okrypterade\n- Favoritdrycker (namn, alkoholmängd, energi och eventuellt produktnummer)\n- Egna drinkar (namn, delar och deras mängder, styrkor, energier och eventuella produktnummer samt den alkohol- och energimängd som räknats ut av dem; namnet och delarna krypterade). Recepten syns bara för dig\n- Om du på webbplatsen anger hur du mådde morgonen efter drickandet sparas anteckningen (från pigg till förskräcklig) krypterad och kvällens datum. Anteckningarna syns bara för dig, inte för grupper, på skärmlänkar eller för administrationen. Kvällens portioner och promilletopp räknas ut av dina drycker när du öppnar sidan och sparas inte. Om du hoppar över frågan på startsidan noteras det bara i din webbläsares lagringsutrymme. Ingenting frågas via avisering eller meddelande\n- Vid streckkodssökning skickas bara streckkodens nummer till Alkometriikka (och via den till Alko). Bilder sparas inte\n- Om du lägger till en produkt som Alko inte känner till för en streckkod syns dess uppgifter (streckkod, namn, storlek, styrka, energi) för alla, och de skickas inte till Alkometriikka. Till ditt konto sparas att du lade till den, så att du kan redigera den. Administratörerna ser tillägarens namn och kan verifiera kontot, och då begränsas tilläggen inte. Produkten blir kvar för andra att använda även om ditt konto raderas\n- En felanmälan om en produkt som en användare lagt till sparas kopplad till ditt konto, med meddelandet krypterat, tills en administratör behandlar den, högst 90 dagar. Administratörerna ser meddelandet och produkten, men inte anmälaren\n- Om en administratör begränsar användningen av ditt konto på grund av missbruk sparas på ditt konto vad begränsningen gäller och när den upphör (orsaken sparas inte). Uppgiften raderas när begränsningen upphör\n- Hashvärden av dina gruppers identifierare samt gruppernas namn krypterade (Telegram-gruppens rubrik, som uppdateras när boten används i gruppen eller rubriken ändras)\n\nGruppernas meddelanden, telefonnummer eller andra uppgifter sparas inte.\n\n<b>Grund och lagringstid</b>\nUppgifter om alkoholbruk är hälsouppgifter, så behandlingen grundar sig på ditt uttryckliga samtycke (dataskyddsförordningen, artikel 6.1 a och artikel 9.2 a), som du ger genom att godkänna användarvillkoren. Du kan återkalla det genom att radera ditt konto.\n\nUppgifterna sparas tills du raderar dem eller ditt konto.{retention}\n\nOm du lämnar registreringen eller något annat steg som boten frågar om på hälft sparas det du hunnit skriva krypterat och raderas efter ungefär ett dygn.\n\n<b>Kan jag få eller radera mina uppgifter?</b>\nJa. /tiedot eller Inställningar → Ladda ner alla uppgifter ger dig alla sparade uppgifter i ett zip-paket, som sidor att bläddra i och som JSON-filer. /data är en CSV-export som är kompatibel med den gamla Bläkkisvuohi.\n\nInställningar → Radera kontot raderar genast alla uppgifter som rör dig.\n\nRättelse eller begränsning av behandlingen kan du be administratören om. Du kan också lämna in ett klagomål till dataombudsmannens byrå (tietosuoja.fi).\n\nInställningar → Gamla drycker: du kan välja att dina drycker, alkometermätningar och morgnarnas anteckningar som är äldre än 14 månader eller 2, 3 eller 5 år raderas automatiskt inom några dagar. Ditt val sparas.{calibration}{discord}{web}\n\n<b>Säkerhetskopior och plats</b>\nServern finns i Finland (UpCloud, Helsingfors). De krypterade säkerhetskopiorna finns i Cloudflares EU-lagring (R2), och raderade uppgifter försvinner också därifrån inom ungefär tre månader.",
    },
  },

  privacy_logins: {
    methods: { telegram: "med Telegram", discord: "med Discord", google: "med Google", microsoft: "med Microsoft", github: "med GitHub", passkey: "med en passkey" },
    oidc: "\n\nNär du loggar in {providers} berättar tjänsten för webbplatsen bara ditt kontos identifierare, av vilken ett hashvärde (HMAC) sparas på samma sätt som av Telegram-identifieraren. Din e-postadress, ditt namn eller din bild begärs eller sparas inte. {providers_subject} ser att du loggade in i Bläkkiskili.",
    discord: "\n\nNär du loggar in med Discord returnerar Discord grundläggande uppgifter om din profil. Webbplatsen använder av dem bara ditt kontos identifierare, sparar ett hashvärde (HMAC) av den samt en krypterad kopia som kontaktuppgift för eventuell senare kontakt via Discord; ditt namn, din bild eller din e-postadress sparas inte. Discord ser att du loggade in i Bläkkiskili.",
    github:
      "\n\nNär du loggar in med GitHub begär webbplatsen inga behörigheter, och GitHub returnerar uppgifter ur din offentliga profil. Webbplatsen använder av dem bara kontots nummeridentifierare, av vilken ett hashvärde (HMAC) sparas på samma sätt som av Telegram-identifieraren; ditt användarnamn, ditt namn, din bild eller din e-postadress sparas inte. GitHub ser att du loggade in i Bläkkiskili.",
    passkey: "\n\nAv en passkey sparas den offentliga nyckeln, dess identifierare samt skapande- och användningstidpunkten. Den privata nyckeln stannar på din enhet eller i din lösenordshanterare.",
    account:
      "\n\nFör ett konto som skapats på webbplatsen sparas det smeknamn du valt, krypterat, i stället för Telegram-namnet. Utan {chat_logins} kan raderingsvarningen skickas som en webbläsaraviseringar bara om du har tagit aviseringar i bruk i inställningarna; annars raderas ett sådant konto utan varning när det inte har använts på {days} dagar.",
    or: " eller ",
    chat_logins: { telegram: "en Telegram-inloggning", both: "en Telegram- eller Discord-inloggning" },
    account_forever: "\n\nFör ett konto som skapats på webbplatsen sparas det smeknamn du valt, krypterat, i stället för Telegram-namnet.",
    local:
      "\n\nWebbplatsen kan också användas utan konto. Då sparas smeknamn, vikt, längd, kön, drycker, favoriter och egna drinkar bara i din webbläsares lagringsutrymme på den här enheten, och ingenting av dem skickas till servern. Sökorden i produktsökningen och numret på den valda produkten går till servern, men de kopplas inte till dig. Dessutom räknas som dagliga antal, utan uppgifter om användaren, hur många webbläsare som börjar använda webbplatsen utan konto, använder den så under en dag och flyttar sina uppgifter till ett konto. I din webbläsares lagringsutrymme antecknas bara vilken dag den senast räknades. Om webbläsarens data töms försvinner uppgifterna. Vissa webbläsare, till exempel Safari, kan också radera dem av sig själva om webbplatsen inte öppnas på en vecka. När du flyttar över uppgifterna till ett webbkonto skickas dryckerna, favoriterna och de egna drinkarna till servern och raderas från enheten när servern har tagit emot dem. Det som kontot inte tar emot stannar på enheten.",
  },

  privacy_controller: {
    named: "Bläkkiskilis personuppgiftsansvarige är dess underhållare {who}.",
    contact: " I dataskyddsfrågor kan du kontakta på Telegram {handle}.",
    contact_email: " I dataskyddsfrågor kan du kontakta per e-post {email}.",
    contact_both: " I dataskyddsfrågor kan du kontakta per e-post {email} eller på Telegram {handle}.",
    unnamed: "Bläkkiskilis personuppgiftsansvarige är dess underhållare.",
  },

  privacy_discord:
    "\n\n<b>Discord</b>\nFrån Discord-boten sparas samma uppgifter som från Telegram: ett hashvärde (HMAC) av identifieraren för ditt Discord-konto samt identifieraren krypterad, så att boten kan skicka privata meddelanden till dig (raderingsvarningar, meddelanden och administrationens meddelanden). Meddelanden som chattmeddelanden kan stängas av i inställningarna. Om privata meddelanden från boten inte är tillåtna uteblir meddelandet.\n\nDitt Discord-användarnamn och visningsnamn sparas krypterade och uppdateras när du använder boten, går med i en servers grupp på webbplatsen eller ditt medlemskap kontrolleras; i serverns grupper visas du med dem även om ett Telegram-konto är kopplat till ditt konto.\n\nNär /moro sägs på en server för första gången blir servern en grupp, som en Telegram-grupp: för den sparas ett hashvärde av serverns identifierare samt identifieraren och serverns namn krypterade. Medlemskapet kontrolleras hos Discord, och de som lämnat servern tas bort från gruppen. Gruppens listor och diagram syns på servern för alla som läser kanalen.\n\nDiscord ser kommandona, uppgifterna du ger i dem och botens svar, eftersom de går via Discord.\n\nEn gruppmedlems promille kan på servern också ses i hens namnmeny (Promillet): den som frågar ser samma rad som i gruppens lista, och ingenting om en servermedlem som inte gått med i gruppen.\n\nDiscord berättar för Bläkkiskili när appen läggs till på en server eller ett Discord-konto eller tas bort från ett konto; av detta sparas bara antalet tillägg och borttagningar. När du tar bort Bläkkiskili från Discords auktoriserade appar upphör de webbsessioner där du loggade in med Discord.{user_install}{activity}",
  privacy_discord_user_install:
    "\n\nDu kan också lägga till Bläkkiskili på ditt eget Discord-konto: då fungerar dina egna kommandon också på andra servrar och i gruppchattar. Där syns svaren bara för dig, och inga grupper skapas av dem.",
  privacy_discord_activity:
    "\n\nDiscord-aktiviteten visar namnen och promillen för medlemmarna i serverns grupp för alla som öppnar den i en röstkanal; medlemmar som syns namnlösa på skärmar visas under namnet Namnlös, och de som lämnat skärmarna syns inte alls.\n\nFör aktiviteten får Bläkkiskili av Discord bara ditt kontos identifierare för att kontrollera att du är i aktiviteten. Dess hashvärde sparas så länge aktivitetens inloggning varar (en timme), så att du kan lägga till drycker från aktiviteten på ditt eget konto. Discord ser användningen av aktiviteten, och sidan går via Discords servrar.",

  // Part of privacy_web with GROUP_EVENTS.
  privacy_group_events:
    "\n\nDe kan också ange när gruppens evenemang börjar och slutar. Medlemmarna ser tiderna och kan spara dem i sin kalender, och gruppens skärmar visar starttiden under dygnet före. Om den som anger tiderna väljer det ser också alla som har en snabbinbjudan till gruppen dem, på inbjudans sida och i utskrifter.\n\nEfter evenemanget ser medlemmarna en sammanfattning med, utan namn, antalet drycker och portioner, hur många som drack, dryckerna timme för timme, livligaste timmen och de drycker som minst två har druckit. I den räknas de nuvarande medlemmarnas drycker under evenemanget, också de som skrivits upp före man gick med, och den visas bara om minst tre medlemmar har skrivit upp drycker. Sammanfattningen sparas inte, men en medlem kan dela en bild av den med gruppens namn på. Gruppens skärmar visar sammanfattningen i två timmar efter evenemanget, utan dryckerna för medlemmar som inte alls syns på skärmar.",
  privacy_web:
    "\n\n<b>Webbplatsen</b>\nPå webbplatsen loggar man in {methods} eller med botens /web-länk.{logins}\n\n<b>Botens app på Telegram (Mini App)</b>\nNär du öppnar webbplatsen på Telegram som botens app (Mini App) sker inloggningen automatiskt: Telegram ger sidan grundläggande uppgifter om ditt Telegram-konto i signerad form (identifierare, namn, användarnamn och språk), av vilka bara identifieraren används för inloggningen. Om du skapar ett konto i appen eller genom att logga in på webbplatsen med Telegram sparas ditt Telegram-smeknamn och fullständiga namn krypterade som i boten; andra av dessa uppgifter sparas inte.\n\nI appen laddas filer (till exempel nedladdningen av dina uppgifter) ner via Telegram: servern håller filen i minnet högst fem minuter bakom en slumpmässig länk som Telegram hämtar. När du delar ett diagram till Telegram i appen skickar boten bilden till din privata chatt hos Telegram, raderar den därifrån genast och förbereder av den ett meddelande som Telegram skickar till den chatt du väljer.\n\nQR-koden kan i appen läsas med Telegrams egen läsare: Telegram ger sidan bara kodens text.\n\n<b>Session och cookies</b>\nAv inloggningen sparas en session: en slumpmässig identifierare som hashvärde, som går ut efter 30 dagar om webbplatsen inte används, och senast efter 90 dagar. I sessionen noteras också när du senast loggade in eller bekräftade din inloggning, och med vilken passkey om du använde en. Bekräftelse begärs innan du laddar ner dina uppgifter, raderar kontot, ändrar dess inloggningssätt eller skapar en API-nyckel. När ett inloggningssätt läggs till eller tas bort får du ett meddelande om det. IP-adresser sparas inte på disk. Webbplatsen går via Cloudflare, som ser trafiken (till exempel din IP-adress) och kan föra logg över den.\n\nWebbplatsen använder bara cookies som den behöver för att fungera: för inloggningen och för att hålla en öppnad skärmlänk öppen. Det finns ingen spårning och inga annonser.\n\nDet inloggningssätt du senast använde hålls bara i din webbläsares lagringsutrymme, så att det visas först på inloggningssidan, och likaså webbplatsens språk, så att sidan öppnas på samma språk före inloggningen. I webbläsarens lagringsutrymme hålls också annat som gör webbplatsen lättare att använda, till exempel temat du valt, en skärms inställningar och de grupper du senast öppnat, som glöms när du loggar ut.\n\n<b>API-nycklar</b>\nI inställningarna kan du skapa en API-nyckel, med vilken ett eget program kan läsa din promilleuppskattning, dina drycker (namn, mängder och tider), dina favoriter och de drinkar du har gjort av delar, eller bara din promilleuppskattning och dess kurva, om du väljer det. Om du tillåter det när du skapar nyckeln kan den också logga drycker på ditt konto och ångra dem den loggat, lägga till och ta bort favoriter eller lägga till nya produkter som alla kan använda. Något annat kan man inte ändra eller ta bort med nyckeln, och den visar inte dina gruppers uppgifter. Den du ger nyckeln till ser de här uppgifterna tills nyckeln går ut eller du tar bort den.\n\nAv nyckeln sparas ett hashvärde, namnet du ger den (krypterat), vad man får läsa och göra med den samt när den skapades, går ut och senast användes. Den går ut senast efter ett år, och en nyckel som gått ut raderas 30 dagar efter att den gick ut. När en nyckel skapas får du ett meddelande om det, och likaså en vecka innan en nyckel som har använts går ut.\n\n<b>Installerad app och användningsstatistik</b>\nOm du installerar webbplatsen som en app (på telefonens startskärm eller på datorn) noteras i din session när den senast öppnades som app: administrationen ser av det bara hur många konton som använder den installerade appen. Anteckningen försvinner med sessionen.\n\nHur många gånger installationsuppmaningen visats, valen och installationerna räknas som dagliga antal utan uppgift om användaren.\n\nÅrssammanfattningens siffror räknas ut av dina drycker när du öppnar den, och de sparas inte; hur många gånger din egen eller en grupps sammanfattning öppnas, ses till slut och delas som bild räknas på samma sätt som dagliga antal utan uppgift om användaren eller gruppen, och i din webbläsares lagringsutrymme noteras bara att du har sett den och att den redan har räknats.\n\nOm du kommer till webbplatsen utloggad via en länk till Bläkkiskili på en annan webbplats (till exempel ett meddelande på Alkometriikka) räknas besöket och ett konto som skapas under det på samma sätt som dagliga antal utan uppgift om användaren. Uppgiften om länken följer med bara under besöket och medan du skapar kontot, och den sparas inte i ditt konto eller din webbläsare.\n\nDin webbläsare mäter hur snabbt webbplatsen öppnades och svarade på dina tryck och hur mycket sidan rörde sig av sig själv, och skickar siffrorna till servern utan uppgift om användaren. Med dem skickas bara sidans typ, inte adressen, och om fönstret är lika smalt som en telefons. Av siffrorna sparas bara dagliga antal, till exempel hur många gånger webbplatsen öppnades på under två sekunder.\n\nVilka dagar du har använt webbplatsen och när du har stängt uppmaningen hålls bara i din webbläsares eget lagringsutrymme för att tajma uppmaningen, och det skickas inte till servern.\n\n<b>Drycker på din enhet</b>\nEn dryck du loggar hålls i din webbläsares lagringsutrymme (drycken, loggningstiden och en slumpmässig identifierare) tills den har skickats; om anslutningen saknas skickas den när anslutningen kommer tillbaka. Identifieraren sparas med drycken, så att samma dryck inte loggas två gånger, och enbart identifieraren för en raderad dryck sparas i högst nio dagar, så att drycken inte kommer tillbaka till dagboken. Väntande drycker skickas bara till samma konto, och de raderas från enheten när du loggar ut eller raderar kontot.\n\nFör att webbplatsen ska öppnas och uppskattningen fungera utan anslutning sparas också en kopia av dina uppgifter i webbläsarens lagringsutrymme medan du är inloggad: ditt namn och dina inställningar, vikt, längd och kön, din egen kalibrerade modell om du har en, de tre senaste dagarnas drycker och den senaste drycken, favoriter och egna drinkar. Kopian är inte krypterad, så den som använder din enhets webbläsare kan se den. Den raderas när du loggar ut eller raderar kontot, eller när webbplatsen märker att din session har upphört, och en kopia som är äldre än 30 dagar används inte. Botens app i Telegram gör ingen kopia.\n\nOm du i inställningarna tar i bruk antalet drycker på den installerade appens ikon syns kvällens antal drycker på enhetens startskärm för alla som ser den; valet hålls bara i din webbläsares lagringsutrymme.\n\n<b>Bilder, kamera och delning</b>\nAlkos produktbilder samt Telegram-gruppernas bilder och Discord-servrarnas ikoner hämtas via webbplatsens server, så din webbläsare kontaktar inte Alko, Telegram eller Discord för dem. Bilderna sparas inte på disk.\n\nStreckkods- och QR-kodsläsaren använder kameran eller bilden bara i din webbläsare: till servern skickas bara streckkodens nummer eller QR-kodens inbjudan.\n\nNär du delar en länk till en produkt hos Alko eller Alkometriikka, en streckkod, en bild av en streckkod eller en text till den installerade appen läses den i din webbläsare: till servern skickas bara produktnumret, streckkodens nummer eller sökordet, som när du söker själv. Den delade bilden väntar på att läsas bara på din enhet och raderas genast när den lästs; om appen inte redan var igång och delningen hamnar på servern läses och sparas bilden inte. En delad inbjudningslänk öppnar inbjudans sida på samma sätt som när länken öppnas.\n\n<b>Aviseringar och meddelanden</b>\nI inställningarna kan du ta i bruk webbläsarens aviseringar: då sparas adressen till din webbläsares push-tjänst och krypteringsnycklarna krypterade på ditt konto, så att en varning om radering av kontot, besked om ändrade inloggningssätt och Bläkkiskilis meddelanden kan skickas till dig. Aviseringarna går via webbläsarens push-tjänst och används inte till något annat; du kan stänga av dem när som helst.\n\nMeddelandenas lässtatus (vilka meddelanden du redan har sett) sparas på ditt konto, så att varje meddelande visas bara en gång, och likaså om meddelanden skickas till dig som chattmeddelanden (på Telegram, Discord eller som avisering) eller visas först när du använder boten eller webbplatsen. Om ett meddelande inte kan levereras på något sätt (till exempel för att du har blockerat boten) noteras det, så att man inte försöker skicka det igen.\n\n<b>Felrapporter</b>\nOm sidan stöter på ett programfel skickar din webbläsare till servern en beskrivning av felet (felmeddelandet, platsen i webbplatsens programkod och sidans typ, inte adressen, ditt konto eller uppgifter du skrivit). Detsamma görs om din webbläsare hindrar webbplatsens egen programkod från att göra något på grund av webbplatsens säkerhetsinställningar: vad som hindrades och från vilken webbplats det skulle ha hämtats. Rapporterna förmedlas till administratörerna på Telegram eller Discord för att felet ska rättas, och de sparas inte.\n\nEn problemanmälan eller idé som du skickar från inställningarna sparas kopplad till ditt konto och krypterad tills en administratör behandlar den, högst 90 dagar. Med följer de tekniska uppgifter som visas i formuläret (webbplatsens version, webbläsare, skärmstorlek, språk och om du öppnade webbplatsen som app), om du inte lämnar bort dem. Administratörerna ser meddelandet och de tekniska uppgifterna, men inte avsändaren.\n\n<b>Administration</b>\nEn administratör kan söka upp ditt konto med din Telegram- eller Discord-identifierare och ser då kontots namn, inloggningssätt och begränsningar. Om sökningar och begränsningar skickas ett meddelande till alla administratörer: det berättar vilken administratör som gjorde vad, men inte vems konto det gällde.\n\n<b>Vad som syns i grupper</b>\nGruppens medlemmar ser varandras diagramnamn, promilleuppskattningar och hur många portioner de druckit, och /yhteenveto visar för gruppen med namn de av kvällens drycker som minst två medlemmar drack, och hur många som drack var och en, om minst tre drack (inte vem som drack vad). En medlem i en webbgrupp kan också se gruppens namn, promille och portioner i botens meny (Webben → Grupper), och då går de till medlemmen via Telegram eller Discord.\n\nGruppens årsöversikt på webbplatsen visar medlemmarna gruppens år som gemensamma siffror utan namn: till exempel antalet drycker och portioner, kvällen då flest medlemmar drack, tiden för årets senaste dryck och de drycker som minst två medlemmar har druckit. I den räknas de nuvarande medlemmarnas drycker under hela året, också de som skrivits upp före man gick med i gruppen, och den visas bara om minst tre medlemmar har skrivit upp drycker. I en liten grupp kan man ändå av siffrorna sluta sig till vem det gäller. Siffrorna sparas inte, men en medlem kan dela sammanfattningen som en bild med gruppens namn på.\n\nPå morgonen visar gruppens sida medlemmarna också föregående natts diagram och samma siffror och drycker som /yhteenveto.\n\nÄgaren och administratörerna i en webbgrupp kan skriva ett meddelande på gruppens sida, som sparas krypterat och utan uppgift om vem som skrev det. Medlemmarna ser det och, om skribenten väljer det, också alla som ser gruppens skärmar.{events}\n\n<b>Skärmlänkar</b>\nAv gruppen kan man skapa en <b>skärmlänk</b> till exempel för en tv eller någon annan gemensam skärm (i en grupp som skapats på webben kan den skapas av ägaren, administratörerna och inbjudarna): innehavaren av länken ser gruppmedlemmarnas namn och promille utan inloggning, tills länken går ut (efter högst 7 dagar) eller återkallas. För skärmen kan man också välja QR-koden för en snabbinbjudan, och då kan alla som ser skärmen gå med i gruppen. Länken kan återkallas av den som skapade den, av ägaren eller en administratör för en grupp som skapats på webben eller av en Telegram-grupps administratör.\n\nDen som skapade länken samt ägaren och administratörerna för en grupp som skapats på webben kan styra den öppna skärmen från gruppens sida. Valen (språk, tema, färg, textstorlek, läget, dolda namn och ljud) och deras tidpunkter sparas med länken, utan uppgift om vem som gjorde dem, och försvinner när länken gör det.\n\nVar och en kan välja att synas på skärmar som namnlös eller lämna dem helt (på gruppens sida eller i botens privata meddelande med kommandot /nimeton).\n\n<b>Snabbinbjudningar</b>\nÄgaren, administratörerna och inbjudarna i en webbgrupp kan skapa en <b>snabbinbjudan</b> (andra medlemmar ser inte dess länk): en anslutningslänk vars innehavare ser gruppens namn, antalet medlemmar och inbjudans skapares namn (inte om denne syns namnlös på skärmar eller inte alls), och kan med sitt konto gå med i gruppen tills inbjudan går ut eller återkallas av skaparen eller av gruppens ägare eller en administratör. Skaparen väljer när inbjudan går ut (inom högst ett år) eller att den gäller tills den återkallas; den upphör också när skaparen lämnar gruppen eller raderar sitt konto, om inte gruppens ägare eller en administratör har tagit över den.\n\nHur många som har gått med via en inbjudan sparas, men inte vilka de är. Namnet på en inbjudan ser bara de som kan skapa inbjudningar, och det lagras krypterat.\n\nSamma uppgifter syns i förhandsvisningen av länken som till exempel WhatsApp, Telegram eller Discord hämtar när länken delas (Telegram och Discord hämtar den från sina egna servrar). När du delar en snabbinbjudan till Telegram i botens app (Mini App) förbereder boten för Telegram ett inbjudningsmeddelande (gruppens namn, länk och giltighetstid), som Telegram skickar till den chatt du väljer.\n\nEn snabbinbjudan går ut och dess skapares skärmlänkar återkallas också om inbjudarens rätt tas ifrån denne.\n\n<b>Telegram-grupper och Discord-servrar</b>\nGruppens sida och skärmlänken visar Telegram-gruppens bild eller Discord-serverns ikon. För Telegram-gruppens bild och för att administratörerna ska kunna identifieras genom att fråga dem av Telegram sparas gruppens Telegram-identifierare krypterad när boten används i gruppen.\n\nMed den berättar boten också en gång om året för gruppen att gruppens årsöversikt är klar. Meddelandet innehåller inga av gruppens siffror, och vem som helst i gruppen kan stänga av meddelandena med knappen under det.\n\nMan kan också gå med i en Telegram-grupp eller Discord-server som redan finns som grupp från gruppens sida (till exempel från skärmens QR-kod) utan kommandot /moro: då frågas Telegram eller Discord om den inloggningen är med i gruppen eller på servern, och först därefter läggs du till. Till frågan fogas bara gruppens eller serverns identifierare och din egen inloggnings identifierare, och av svaret sparas bara dina namn på den plattformen, krypterade, när du går med i gruppen.\n\n<b>Grupproller och hantering</b>\nÄgaren till en grupp som skapats på webben kan utse medlemmar till administratörer och inbjudare, och administratörerna kan utse inbjudare. Rollen sparas i medlemskapet, den försvinner med medlemskapet, och gruppens medlemmar ser varandras roller.\n\nOm du själv ordnar din lista över grupper sparas även ordningen i dina medlemskap, och bara du ser den.\n\nÄgaren kan ta bort vem som helst ur gruppen, en administratör andra än ägaren och administratörerna.\n\nNamnet på en grupp som skapats på webben sparas krypterat.\n\nEn administratör för Bläkkiskili kan höja en webbgrupps medlemsgräns, till exempel för ett stort evenemang. Administratören söker upp gruppen med länken till dess sida eller en snabbinbjudan och ser då gruppens namn, antalet medlemmar och medlemsgränsen på administrationssidan, men inte medlemmarna. Grupper vars gräns har höjts syns där med samma uppgifter för alla Bläkkiskilis administratörer.",

  privacy_cast:
    "\n\n<b>Att skicka till skärm (Google Cast)</b>\nNär du öppnar sidan där en skärmlänk skickas till en tv eller någon annan skärm, eller inställningarna för en pågående sändning, laddar din webbläsare ner Googles Cast-programvara från Googles servrar, och det gör också skärmen. Google ser då till exempel din IP-adress och enhetens uppgifter och behandlar dem enligt sina egna villkor.\n\nSkärmlänkens nyckel och inställningarna du väljer för skärmen (språk, tema, färg, textstorlek, QR-kod, dolda namn, ljud och OLED-skydd) förmedlas till skärmen via Cast-anslutningen, och skärmen berättar på samma sätt sina inställningar samt identifierarna för gruppen och skärmlänken som den visar.\n\nSkärmlänken som skapas för en sändning som startas från gruppens sida återkallas när sändningen slutar, senast ungefär 15 minuter efter det. På webbplatsens övriga sidor laddas Googles programvara inte.",

  privacy_spotify_test:
    "<b>Spotify-test</b>\nDu är med i ett test där en grupps skärm kan spela musik från Spotify. Bara de som testar ser den här delen. För testet finns numret på ditt Telegram- eller Discord-konto i serverns inställningar tills testet eller ditt deltagande upphör.\n\nNär du ansluter Spotify loggar du in på Spotifys sida, och din webbläsare laddar ner spelaren och omslagsbilderna från Spotifys servrar. Spotify ser då till exempel din IP-adress, enhetens uppgifter och musiken du lyssnar på och behandlar dem enligt sina egna villkor. Gruppens namn, drycker och promille skickas inte till Spotify.\n\nNycklarna som Spotify ger finns bara i webbläsarens öppna flik tills du stänger den eller kopplar från, och de skickas inte till Bläkkiskilis server. Detsamma gäller en Jam-inbjudan som du klistrar in på skärmen. Dina spellistor hämtas till din webbläsare när du öppnar musikvalet, och deras namn syns då på skärmen. De skickas inte till Bläkkiskilis server. När du söker låtar skickar din webbläsare sökorden direkt till Spotify, och för kön och uppspelningen ger du tillstånd att se och styra uppspelningen och kön på ditt Spotify-konto. Låtarna i kön syns på skärmen när du öppnar den. Skärmen visar och kan styra även musik som spelas på dina andra Spotify-enheter, och enheternas namn syns när musik spelas på dem eller du öppnar enhetslistan. En privat session på Spotify visas inte. Spelaren kräver också tillstånd till ditt Spotify-kontos e-postadress och abonnemangsuppgifter, men Bläkkiskili hämtar dem inte. Du kan återkalla tillståndet i ditt Spotify-kontos inställningar.",

  privacy_calibration:
    "\n\n<b>Alkometermätningar</b>\nDu kan spara alkometervärden (/mittaus eller webbplatsens Kalibrering) för att jämföra dem med uppskattningarna. Av en mätning sparas tidpunkten samt krypterat värdet och enheten, alkometerns tillverkare och modell (om du berättar), anteckningar och vikt, längd och kön vid tillfället då mätningen lades till.\n\nMätningarna syns bara för dig, inte för grupper, på skärmlänkar eller för administrationen. Serverns administratör kan tekniskt läsa dem som dina övriga uppgifter, eftersom denne har tillgång till databasen och krypteringsnyckeln.\n\nOm du tar i bruk en egen kalibrerad modell sparas på ditt konto ditt val samt de tal som räknats ut av mätningarna (krypterade) och tidpunkterna då de togs i bruk (så att tidigare uppskattningar inte ändras), tills du raderar ditt konto. Din promille räknas då med modellen överallt, också i grupper och på skärmlänkar. Anmälan till forskning (på webbplatsen) är frivillig, inte på som standard, och kan återkallas när som helst. Av den sparas bara versionen av den godkända texten och tidpunkten. För närvarande samlas inget forskningsmaterial in, och dina uppgifter förs inte över eller lämnas ut någonstans.",

  research_consent: [
    "Anmälan till forskning är frivillig och skild från dina egna mätningar. Den är inte på som standard, och den påverkar inte hur du kan använda Bläkkiskili.",
    "För närvarande samlas inget forskningsmaterial in. Av anmälan sparas bara uppgiften om att du anmälde dig, versionen av den här texten och tidpunkten. Dina mätningar eller andra uppgifter förs inte över eller lämnas ut någonstans.",
    "Om insamlingen av material inleds är avsikten att bara ta med de uppgifter som behövs för att jämföra mätningarna, utan namn eller identifierare: värdet och enheten, alkometerns modell, dryckernas alkoholmängder och tider i förhållande till mätningen (inga datum), avrundad vikt och längd, kön samt uppskattningarna och hur de räknats ut. Materialet skulle användas för att utvärdera och utveckla beräkningen av promilleuppskattningar, och resultat skulle publiceras bara som sammanfattningar.",
    "Innan något samlas in berättas insamlingens exakta villkor (till exempel vem som behandlar materialet, var och hur länge det sparas) i en ny version av den här texten, och du blir tillfrågad på nytt. Den här anmälan tillåter ensam inte insamling av några uppgifter. Tidigare sparade mätningar förs inte in i materialet utan ett separat samtycke.",
    "Du kan återkalla anmälan när som helst på den här sidan, och då raderas uppgiften om den. Dina egna mätningar finns kvar på ditt konto tills du raderar dem.",
  ],

  terms_where: " och på webbplatsen {url}",
  terms:
    "<b>Användarvillkor</b>\n\nDe här villkoren gäller Bläkkiskilis botar och webbplats. Genom att använda Bläkkiskili har du godkänt dem. Bläkkiskilis huvudsyfte är att uppskatta mängden alkohol i kroppen. Bläkkiskilis funktion kan ändras eller upphöra när som helst. Du måste vara över 18 år för att använda Bläkkiskili. Bläkkiskilis utvecklare eller administratörer ansvarar inte för någon direkt eller indirekt skada som användningen av tjänsten kan orsaka. Bläkkiskili är gratis att använda.\n\nFör funktioner som promilleuppskattning sparar Bläkkiskili uppgifter om användarna och använder dem i beräkningen. Uppgifter som kan kopplas direkt till dig hashas eller krypteras innan de sparas. Uppgifterna säljs inte, och de lämnas inte ut till någon för egna syften. De tjänsteleverantörer som behövs för att tillhandahålla tjänsten behandlar dem bara för det ändamålet: server- och säkerhetskopieringstjänster, Cloudflare som förmedlar webbplatsens trafik samt Telegram och Discord, via vilka botens meddelanden går. Dessutom ser dina uppgifter de som du själv visar dem för: medlemmarna i dina grupper samt de som tittar på skärmlänkar och Discord-aktiviteten. Närmare om saken berättas i integritetsuppgifterna. Du kan ladda ner dina uppgifter med kommandot /tiedot eller Inställningar → Ladda ner alla uppgifter och radera dem när som helst i inställningarna.{retention}\n\n<b>Delat innehåll</b>\nProdukter du lägger till för streckkoder syns för alla användare, och de blir kvar för andra att använda även om du raderar ditt konto. Skriv inte kränkande innehåll eller andras personuppgifter i produkter, gruppnamn eller annan text som syns för andra; administratörerna kan radera sådant innehåll. Den som skapar en skärmlänk eller snabbinbjudan ansvarar för vem länken delas med: innehavaren av en skärmlänk ser gruppmedlemmarnas namn och promille, och innehavaren av en snabbinbjudan kan gå med i gruppen. Återkalla länken om den hamnar i fel händer.\n\nUppskattningarna som Bläkkiskili ger är uppskattningar och går inte under några omständigheter att lita helt på. Uppskattningarna eller jämförelsen av dem med alkometervärden säger inte om du är i skick att köra eller om det är säkert eller lagligt att köra. Följ lagen när du använder alkohol.\n\nDe här användarvillkoren kan ändras när som helst utan särskilt meddelande. De senaste användarvillkoren kan alltid läsas med botens kommando /terms{where}. Den finska versionen av de här villkoren är den som tillämpas.",

  retention:
    " Kontot och alla dess uppgifter raderas automatiskt om Bläkkiskili inte har använts på {months} månader. Du får en varning om detta som privat meddelande eller webbläsaravisering {warn_days} dagar i förväg.",

  inactivity_warning:
    "🐐 <b>Bäää!</b> Du har inte använt Bläkkiskili på {months} månader, så ditt konto och alla dina uppgifter raderas om {warn_days} dagar.\n\nOm du vill behålla ditt konto, använd boten, till exempel med kommandot /start. Du kan ladda ner alla sparade uppgifter med kommandot /tiedot.",

  inactivity_push_title: "Bläkkiskili",
  inactivity_push_body:
    "Du har inte använt Bläkkiskili på {months} månader. Ditt konto och alla dina uppgifter raderas om {warn_days} dagar. Om du vill behålla ditt konto, öppna Bläkkiskili.",
  inactivity_push_keep: "Behåll kontot",
  inactivity_push_data: "Ladda ner uppgifter",

  group_year: {
    text: "🎉 <b>Gruppens {year} är klart</b>\n\nKili räknade ihop gruppens år: den mest gemensamma kvällen, den mest gemensamma drycken och vilket slags gäng ni är. Inga namn nämns.\n\nÖversikten syns bara för gruppens medlemmar (anslut dig med /moro), och den finns på gruppens sida till och med 14.1.",
    open: "🎉 Öppna gruppens år",
    off: "🔕 Inga fler sådana meddelanden",
    on: "🔔 Meddelandena är av, slå på",
  },
  // To the admins: someone sent feedback from the website's settings (feedbackNotice in src/bot/admin.ts).
  feedback_admin: {
    problem: "🐞 <b>Ny problemanmälan</b>\n\nLäs och kvittera den på administrationssidan:\n{link}",
    idea: "💡 <b>Ny idé</b>\n\nLäs och kvittera den på administrationssidan:\n{link}",
  },

  admin_notice: {
    message: "🛡 <b>Administratören {name}</b>\n\n{actions}\n\nOm ingen av er gjorde detta är en administratörs konto i fel händer: agera genast (RUNBOOK, avsnitt 6).",
    find: "sökte upp en användares konto på administrationssidan",
    find_none: "sökte en användare på administrationssidan, men det fanns inget konto",
    restrict: "begränsade en användares konto: {scope}, {until}",
    lift: "hävde en begränsning av en användares konto: {scope}",
    scopes: { all: "hela tjänsten", products: "produkter", reports: "felanmälningar" },
    verify: "verifierade en person som lägger till produkter",
    unverify: "återkallade verifieringen av en person som lägger till produkter",
    find_group: "sökte upp en grupp med dess länk på administrationssidan",
    find_group_none: "sökte en grupp på administrationssidan, men den fanns inte",
    group_limit: "ändrade en webbgrupps medlemsgräns till {limit}",
    product_edit: "redigerade en produkt som en användare lagt till, <b>{name}</b> (<code>{ean}</code>)",
    product_delete: "raderade en produkt som en användare lagt till, <b>{name}</b> (<code>{ean}</code>)",
    reports_cleared: "kvitterade felanmälningarna om <b>{name}</b> (<code>{ean}</code>)",
    feedback_cleared: "kvitterade en problemanmälan eller en idé",
    more: "och {count} till",
  },

  // A way to sign in was added or removed (src/bot/loginnotice.ts), wherever it was done.
  login_change: {
    added: "🔐 Ett inloggningssätt lades till på ditt konto: <b>{login}</b>.{help}",
    removed: "🔐 Ett inloggningssätt togs bort från ditt konto: <b>{login}</b>.{help}",
    help: "\n\nOm du gjorde detta själv behöver du inte göra något. Om inte kan någon annan använda ditt konto: öppna webbplatsens inställningar, ta bort de inloggningssätt du inte känner igen och logga ut överallt.",
    push_title: "🔐 Inloggningssätten ändrades",
    push_body: {
      added: "Ett inloggningssätt lades till på ditt konto: {login}. Om du inte gjorde detta själv, öppna inställningarna.",
      removed: "Ett inloggningssätt togs bort från ditt konto: {login}. Om du inte gjorde detta själv, öppna inställningarna.",
    },
  },

  // A personal API token was made in Settings (src/bot/loginnotice.ts).
  api_token_created: {
    message: "🔑 En API-nyckel skapades på ditt konto: <b>{name}</b>.\n\n{can} Om du gjorde detta själv behöver du inte göra något. Om inte kan någon annan använda ditt konto: öppna webbplatsens inställningar, ta bort nyckeln och de inloggningssätt du inte känner igen och logga ut överallt.",
    can_read: "Med den kan man läsa din promilleuppskattning, dina drycker och dina favoriter utan att logga in.",
    can_read_estimate: "Med den kan man läsa din promilleuppskattning utan att logga in, men inte dina drycker.",
    can_log: "Den kan också logga drycker och ångra dem den loggat.",
    can_edit_favorites: "Den kan också lägga till och ta bort favoriter.",
    can_add_products: "Den kan också lägga till nya produkter som alla kan använda.",
    push_title: "🔑 Ny API-nyckel",
    push_body: "En API-nyckel skapades på ditt konto: {name}. Om du inte gjorde detta själv, öppna inställningarna.",
  },

  api_token_expiring: {
    message: "🔑 Din API-nyckel <b>{name}</b> går ut {date}. Efter det slutar programmet som använder den att fungera.\n\nOm du fortfarande behöver den, skapa en ny i webbplatsens inställningar och byt ut den i programmet.",
    push_title: "🔑 API-nyckel går ut",
    push_body: "Din API-nyckel {name} går ut {date}. Om du fortfarande behöver den, skapa en ny i inställningarna.",
  },

  announcement: "📣 <b>Nyhet {date}</b>\n{text}",

  announcement_push_title: "📣 Nyhet",

  about:
    "<b>Bläkkiskili</b> uppskattar alkoholhalten i blodet utifrån dina drycker. Det bygger på Joonas Ulmanens (@ultsi) ursprungliga Bläkkisvuohi (https://gitlab.com/ultsi-projects/blakkisvuohi), men underhålls inte av den ursprunglige upphovsmannen. Bläkkiskili är fri programvara med licensen GPLv3 eller en senare version.\n\nAlkos produktuppgifter kommer från <a href=\"https://alkometriikka.fi\">Alkometriikka</a>.{source}{version}{maintainer}\n\nAnvändarvillkor: /terms",

  commands: {
    moro: "Ha en lugn bakfylla tillsammans med kompisarna i {chat_title}.",
    moro_register: "Registrera dig först med knappen nedan. När kontot är klart lägger jag till dig i gruppen {chat_title}.",
    moro_joined: "Jag lade till dig i gruppen {chat_title}.",
    moro_retry: "Jag lyckades inte lägga till dig i gruppen {chat_title}: skriv /moro där igen.",
    poistu: "Inga fler gemensamma bakfyllor med kompisarna i {chat_title}.",
    promillet_group: "Berusningsnivån hos användarna i <b>{chat_title}</b>:\nAnvändare...‰ (portioner 12 h/24 h)\n\n{list}",
    promillet_item: "{name}... {permilles} ({std12h}/{std24h})",
    annokset_group: "Berusningsnivån hos användarna i <b>{chat_title}</b>:\nAnvändare...portioner (totalt 12 h/24 h)\n\n{list}",
    annokset_item: "{name}... {standard_drinks} st ({std12h}/{std24h})",
    nobody: "Ingen har druckit. Ännu.",
    list_title: "<b>Kommandon</b>",
    kuvaaja_title: "Promillediagram feat. {name}",
    kuvaaja_empty: "Inget att rita: ingen har druckit på sistone. Ännu.",
    yhteenveto: {
      title: "<b>Sammanfattning av {Weekday}-kvällen</b>\n{chat_title} · från {date} kl. 12",
      totals: "🍻 {drinks}, {standard_drinks} portioner, {people}",
      busiest: "⏰ Livligaste timmen: kl. {hours}, {drinks}",
      top: "🏆 Det här drack flest:",
      top_item: "• {name}: {people}",
      drink_one: "{n} dryck",
      drink_many: "{n} drycker",
      person_one: "{n} drickare",
      person_many: "{n} drickare",
      empty: "På {Weekday}-kvällen ({date}) loggades inga drycker i gruppen {chat_title}.",
    },
    adopted: "Jag tog med {count} medlemmar från den gamla Bläkkisvuohi till den här gruppens listor.",
    stats_private:
      "Under {day_count} dagar har du fått i dig {grams} gram alkohol, vilket motsvarar {standard_drinks} portioner. I genomsnitt har du druckit {avg} portioner per dag.",
    stats_global_count: "{n} drycker",
    stats_global_grams: "{n} portioner",
    stats_unit_count: "i drycker",
    stats_unit_grams: "i portioner",
    stats_group:
      "Statistik:\n\nGruppens medlemmar har under {day_count} dagar fått i sig {grams} gram alkohol, vilket motsvarar {standard_drinks} portioner. I genomsnitt har man druckit {avg} portioner per dag. Dessutom har alla användare globalt loggat sammanlagt {global}. Skål!\n\nTopp 10-statistik <b>{unit}</b>:\n\n{list}",
    laatta_confirm: "Du är på väg att spy upp den dryck du drack senast ({name}, {created}). Är du säker?",
    laatta_cancel: "Spyan avbröts.",
    whoami:
      "Användare {name}\nVikt: {weight}kg\nLängd: {height}cm\nKön: {gender}\nKontot skapat: {created}",
    data_reply: "Här är alla uppgifter som hör till ditt användarkonto. Du kan föra tillbaka dem med kommandot /tuo.",
    gdpr_reply: "Här är alla dina sparade uppgifter. Packa upp paketet och öppna index.html. Filerna är avsedda för att granska uppgifterna, inte för att importeras på nytt som den gamla /data-exporten.",
    data_too_many: "Du har redan laddat ner dina uppgifter {max} gånger inom en timme. Försök igen senare.",
    data_link: "Dina uppgifter laddas ner från webbplatsen, så att filen inte blir kvar i den här chatten: {link}\n\n{where}\n\nLänken fungerar en gång och går ut om {minutes} minuter. Dela den inte med andra: med den kommer man in på ditt konto.",
    data_link_all: "Tryck på <b>Ladda ner</b> vid <b>Fullständig dataexport</b> på sidan.",
    data_link_csv: "Öppna <b>Gamla Bläkkisvuohis CSV-filer</b> på sidan och tryck på <b>Ladda ner mina uppgifter</b>. Du kan föra tillbaka paketet med kommandot /tuo.",
    data_link_app: "📥 Ladda ner i Telegram",
    data_none: "Inga uppgifter har sparats för ditt användarkonto.",
    yhdista: {
      usage:
        "Med det här kommandot kopplar du det här Telegram-kontot till ett konto som du skapat i en annan tjänst. Skapa där en kopplingskod i inställningarna och skicka <code>/yhdista KOD</code> hit.",
      done: "Kopplat! Du kan nu använda ditt konto {name} också härifrån.",
      invalid: "Koden är fel eller har gått ut. Skapa en ny kod och försök igen.",
      already_linked: "Det här Telegram-kontot är redan kopplat till det här kontot.",
      has_account:
        "Det här Telegram-kontot har redan ett eget konto, och konton kan inte slås ihop. Om du vill använda det andra kontot, ladda ner dina uppgifter med kommandot /data och radera det här Telegram-kontots egna konto i inställningarna.",
      platform_taken: "Ett annat Telegram-konto är redan kopplat till kontot. Koppla bort det först i kontots inställningar.",
    },
    web: "Med den här länken loggar du in på webbplatsen: {link}\n\nLänken fungerar en gång och går ut om {minutes} minuter. Dela den inte med andra: med den kommer man in på ditt konto.",
    web_group: {
      text: "Sidan för gruppen {chat_title} på webben: {link}\n\nSidan syns bara för gruppens medlemmar.{join} Om du inte har loggat in på webbplatsen ännu, skicka mig /web i ett privat meddelande, så får du en inloggningslänk. Öppna sedan den här länken igen.",
      join: " Gå först med i gruppen med kommandot /moro.",
      text_app:
        "Sidan för gruppen {chat_title}: {link}\n\nSidan öppnas i Telegram och syns bara för gruppens medlemmar.{join} I webbläsaren finns sidan {web_link}: logga först in genom att skicka mig /web i ett privat meddelande.",
    },
    admin_stats:
      "Statistik:\nAntalet användare är totalt {users} st, varav {active14} aktiva inom 14 dagar och {active7} aktiva inom 7 dagar.\nAntalet grupper är totalt {groups} st, varav {groups14} aktiva inom 14 dagar och {groups7} aktiva inom 7 dagar. Dessutom har alla användare sammanlagt loggat {drinks} drycker.\nTopp 10-statistik:\n\n{list}",
    help:
      "Bläkkiskili hjälper dig och dina vänner att hålla koll på hur berusade ni är (läs: er promille). Börja med att skicka /start till mig i ett privat meddelande.\n\nSkapa först ett konto. Sedan kan du börja logga drycker från /start-menyn. Jag kan också läggas till i en grupp, och då visar jag med kommandot /promillet allas berusningsnivåer i gruppen. Var och en i gruppen måste dock säga /moro i gruppen för att komma med på listan.{web}\n\nAlla kommandon: /komennot",
    mittaus: {
      usage: "Lägg till ett värde: <code>/mittaus 0,45</code> (‰), <code>0,045 %</code> eller <code>0,21 mg/l</code>. En tidigare tidpunkt: <code>/mittaus 0,45 klo 23.10</code>.",
      web: " Redigering och diagram: sidan Kalibrering (/web).",
      disclaimer: "Inget av värdena säger om du är i skick att köra. Drick inte mer på grund av mätningar.",
      saved: "Sparat: <b>{reading}</b>{converted} kl. {time}.",
      converted: " (≈ {permilles}‰)",
      compared: "Uppskattningen då: <b>{estimate}‰</b>, skillnad (uppskattning − mätning) {difference}‰{relative}.",
      relative: " ({percent} %)",
      absorption: "Uppskattningen steg fortfarande.",
      elimination: "Uppskattningen sjönk.",
      no_drinks: "Ingen jämförelse: det finns inga drycker under de föregående 3 dygnen.",
      invalid: "Jag förstod inte värdet.",
      invalid_value: "Värdet är inte giltigt: högst 5 ‰, 0,5 % eller 2,5 mg/l.",
      invalid_time: "Mättidpunkten kan inte vara i framtiden.",
      full: "Du har redan så många mätningar som det går. Ta bort några gamla på sidan Kalibrering.",
      summary_title: "<b>Alkometermätningar</b>",
      none: "Inga mätningar ännu.",
      counts: "Mätningar {count}, jämförbara {comparable}.",
      stats: "Uppskattning − mätning: medelfel {mean}‰, absolut fel i genomsnitt {mae}‰ ({n} mätningar).",
      too_few: "Statistiken visas från {min} jämförbara mätningar.",
      latest: "<b>De senaste</b>",
      line: "{date} mätning {measured}‰, uppskattning {estimate}‰ ({difference})",
      line_no_drinks: "{date} mätning {measured}‰, ingen jämförelse",
      model_active: "<b>Egen modell i bruk</b> från {since}: alkohol ×{dose}, förbränning {rate}‰/h. Till standardmodellen: /mittaus oletus",
      model_ready:
        "<b>Egen modell klar:</b> alkohol ×{dose}, förbränning {rate}‰/h (standard {default_rate}). Absolut fel: standard {cv_default}‰, egen {cv_calibrated}‰. Ta i bruk: /mittaus oma",
      model_no_better: "<b>Egen modell</b> är ännu inte bättre än standardmodellen (absolut fel: standard {cv_default}‰, egen {cv_calibrated}‰). Lägg till mätningar från olika dryckestillfällen.",
      model_waiting:
        "<b>Egen modell:</b> lämpliga mätningar {samples}/{min_samples}, dryckestillfällen {sessions}/{min_sessions}. En lämplig mätning görs när promillen redan sjunker, minst {min_minutes} min efter den senaste drycken.",
      model_waiting_chosen: " Tas i bruk när den är klar.",
      model_try: " Prova ändå: /mittaus kokeile",
      model_trial_active:
        "<b>Egen modell på prov</b> från {since}: alkohol ×{dose}, förbränning {rate}‰/h. Den har ännu inte bekräftats. Till standardmodellen: /mittaus oletus",
      model_on_trial:
        "Den egna modellen är på prov från och med nu (alkohol ×{dose}, förbränning {rate}‰/h), också i grupper. Den har ännu inte bekräftats, och talen ändras med mätningarna. Tidigare uppskattningar ändras inte. Till standardmodellen: /mittaus oletus",
      model_bound_low_dose:
        " <b>Mätningarna är klart lägre än uppskattningarna</b>, och modellen kan inte helt korrigera skillnaden. Modellen upprepar alkometerns fel, så kontrollera dryckerna, enheten och alkometern. Om du är osäker, håll dig till standardmodellen.",
      model_bound_high_dose:
        " <b>Mätningarna är klart högre än uppskattningarna</b>, och modellen kan inte helt korrigera skillnaden. Kontrollera att alla drycker har loggats.",
      model_bound_burn:
        " <b>Förbränningen avviker mycket från uppskattningen</b>, och modellen kan inte helt korrigera skillnaden. Lägg till mätningar från olika kvällar.",
      model_on:
        "Den egna modellen är i bruk från och med nu (alkohol ×{dose}, förbränning {rate}‰/h), också i grupper. Tidigare uppskattningar ändras inte. Modellen upprepar din alkometers fel. Till standardmodellen: /mittaus oletus",
      model_off: "Standardmodellen ({algorithm} v{version}) är i bruk från och med nu. Tidigare uppskattningar ändras inte.",
      model_note: "\nEgen modell: alkohol ×{dose}, förbränning {rate}‰/h.",
    },
    help_web: "\n\nMed webbplatsens skärmlänk kan gruppens promille också visas till exempel på en tv. Om du inte vill att ditt namn eller du själv ska synas på skärmen, skicka mig /nimeton i ett privat meddelande.",
  },
};

export const D_SV: DiscordStrings = {
  telegram_account: "Telegram-konto",
  discord_account: "Discord-konto",
  user404: "Skapa först ett konto med kommandot /tunnus (eller från menyn /start → Skapa konto).",
  terms_required: "Godkänn först användarvillkoren: skapa kontot på nytt med kommandot /tunnus.",
  guild_only: "Använd det här kommandot på en server.",
  rate_limited: "Ta det lugnt: för många kommandon på kort tid.",
  retry: "Försök igen",
  groups: {
    server: "Server",
    moro_already: "Du är redan med på listorna för gruppen {chat_title}.",
    poistu_not_member: "Du är inte med på listorna för gruppen {chat_title}.",
  },
  import: {
    no_telegram:
      "Den gamla Bläkkisvuohis filer är bundna till ett Telegram-konto. Koppla först ditt Telegram-konto till ditt konto (Inställningar → Kopplade tjänster och /yhdista), eller importera filerna på Telegram.",
    intro:
      "Importera den gamla Bläkkisvuohis filer med kommandot <code>/tuo tiedosto:</code> antingen som en zip-fil eller en i taget: först <b>user.csv</b>, sedan <b>drinks.csv</b> och vid behov <b>groups.csv</b>. De passar bara det Telegram-konto som de laddades ner med, så det Telegram-kontot måste vara kopplat till ditt konto.",
  },
  data_no_telegram:
    "CSV-filer i den gamla Bläkkisvuohis format kräver ett Telegram-konto, och något sådant är inte kopplat till ditt konto. Alla dina uppgifter får du med kommandot /tiedot.",
  barcode: {
    usage: "Ange streckkodens nummer (<code>/viivakoodi numero:</code>) eller en bild av streckkoden (<code>/viivakoodi kuva:</code>).",
    not_image: "Bilagan är inte en bild.",
  },
  activity: {
    open: "🐐 Öppna skärmen",
    unavailable: "Skärmen öppnas bara på en server där Bläkkiskili har lagts till.",
  },
  member: {
    command: "Promille",
    permilles: "<b>{chat_title}</b>\nAnvändare...‰ (portioner 12 h/24 h)\n\n{line}",
    not_member: "{name} är inte med på listorna för gruppen <b>{chat_title}</b>. Man går med i gruppen med kommandot /moro.",
    no_group: "Servern har ännu ingen grupp. Den uppstår när någon säger /moro.",
  },
  yhdista_usage:
    "Med det här kommandot kopplar du det här Discord-kontot till ett konto som du skapat i en annan tjänst. Skapa där en kopplingskod i inställningarna och ange <code>/yhdista KOD</code> här.",
  help:
    "Bläkkiskili hjälper dig och dina vänner att hålla koll på hur berusade ni är (läs: er promille). Mina svar syns bara för dig, förutom serverns gemensamma listor.\n\nSkapa först ett konto med kommandot /tunnus. Sedan kan du logga drycker från menyn /start eller med kommandot /juoma, som också söker i Alkos sortiment. Servern är en egen grupp: /moro tar med dig på dess listor, och /promillet visar berusningsnivån hos alla som gått med.\n\nAlla kommandon: /komennot",
  forms: {
    search: { title: "Sök hos Alko", query: "Produktens namn (och vid behov mängd)", placeholder: "karhu 50 cl" },
    amount: { title: "Annan mängd", amount: "Mängd", placeholder: "33 cl" },
    custom_drink: { title: "Egen dryck", drink: "Mängd (cl) och styrka (%)", placeholder: "33 4.7" },
    late: {
      title: "Efterloggning",
      hours: "Hur många timmar sedan började du?",
      drinks: "Drycker: mängd (cl) och styrka (%)",
      placeholder: "33 4.7 33 4.7 4 40",
    },
    weight: { title: "Vikt", weight: "Vikt (kg)" },
    height: { title: "Längd", height: "Längd (cm)" },
    name: { title: "Eget namn", name: "Namn (2–32 tecken)" },
    register: {
      title: "Skapa konto",
      weight: "Vikt (kg)",
      height: "Längd (cm)",
      gender: "Kön",
      terms: "Jag har läst och godkänner användarvillkoren",
      terms_description: "Villkoren finns ovan. Utan godkännande skapas inget konto.",
    },
    barcode: {
      title: "Streckkod",
      number: "Streckkodens nummer",
      photo: "Eller en bild av streckkoden",
      photo_description: "Av bilden läses bara streckkodens nummer, och bilden sparas inte.",
    },
    product: {
      title_add: "Lägg till produkt",
      title_edit: "Redigera produkten",
      name: "Namn",
      amount: "Storlek (cl) och styrka (%)",
      amount_placeholder: "33 4.7",
      kcal: "Energi (kcal / 100 ml, frivillig)",
    },
    report: { title: "Anmäl fel", message: "Vad är fel med produkten?" },
  },
};
